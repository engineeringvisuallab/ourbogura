/**
 * ANIMAL + BIRD CALLS (2026-12-08, Roktim: "sound soho"): every call is SYNTHESISED here with WebAudio (oscillators, noise,
 * formant filters, pitch / volume envelopes). No recordings, nothing from anyone else.
 *  - cow / buffalo: a long low "hamba" moo (two formants, the pitch rises then falls)
 *  - goat / sheep: a shaky bleat (fast tremolo)          - dog: 1..3 short barks      - cat: a "mi-aaow" glide
 *  - chicken: clucks, at dawn a rooster crow                - duck: nasal quacks        - horse: a falling whinny
 *  - crow: harsh caws    - small birds: quick whistled chirps    - kite / eagle: a thin high cry
 * Each call is panned left / right and gets quieter with distance (silent beyond `far`).
 */
export type Call = 'cow' | 'buffalo' | 'goat' | 'sheep' | 'dog' | 'cat' | 'chicken' | 'rooster' | 'duck' | 'horse' | 'crow' | 'chirp' | 'raptor' | 'parrot';

export const FAR: Record<Call, number> = {
  cow: 90, buffalo: 90, goat: 55, sheep: 55, dog: 110, cat: 30, chicken: 40, rooster: 160, duck: 45, horse: 90, crow: 120, chirp: 50, raptor: 160, parrot: 80,
};

/** Loudness trim per call (the narrow formant filters leave some calls much quieter than others). */
const LEVEL: Record<Call, number> = {
  cow: 0.6, buffalo: 0.55, goat: 2.2, sheep: 1.7, dog: 1.1, cat: 2.6, chicken: 3.2, rooster: 1.2, duck: 3.8, horse: 0.8, crow: 2.6, chirp: 0.85, raptor: 0.85, parrot: 2.8,
};

export class AnimalSounds {
  private ctx: BaseAudioContext | null = null;
  private offline = false;
  private out: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  /** 0..1 master volume of the animal calls. */
  volume = 0.7;

  private ensure(): BaseAudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      this.ctx = new AudioContext();
    } catch {
      return null;
    }
    this.setup();
    return this.ctx;
  }

  private setup(): void {
    if (!this.ctx) return;
    this.out = this.ctx.createGain();
    this.out.gain.value = this.volume;
    this.out.connect(this.ctx.destination);
    const n = this.ctx.sampleRate;
    this.noiseBuf = this.ctx.createBuffer(1, n, n);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  }

  /** Dev studio: every call one after another (`gap` s apart, 5 m away) rendered offline to a buffer, to listen / save as WAV. */
  async renderDemo(calls: Call[], gap = 2.6): Promise<AudioBuffer> {
    const off = new OfflineAudioContext(2, Math.ceil(44100 * (calls.length * gap + 1)), 44100);
    const keep = this.ctx;
    this.ctx = off;
    this.offline = true;
    this.setup();
    calls.forEach((c, i) => this.play(c, 5, 0, 1, i * gap));
    this.ctx = keep;
    this.offline = false;
    return off.startRendering();
  }

  /**
   * Play `call` at distance `d` (m), `pan` -1 (left) .. 1 (right). `pitch` scales the voice (big / small animal, 1 = normal).
   * Returns false when nothing was played (too far, no audio).
   */
  play(call: Call, d: number, pan: number, pitch = 1, at = 0): boolean {
    const far = FAR[call];
    if (d > far) return false;
    const ac = this.ensure();
    if (!ac || !this.out) return false;
    if (!this.offline) {
      const rt = ac as AudioContext;
      if (rt.state === 'suspended') void rt.resume();
      if (rt.state !== 'running') return false;
    }
    const vol = Math.pow(1 - d / far, 1.6) * Math.min(1, 6 / Math.max(6, d)) ** 0.3;
    if (vol < 0.01) return false;
    const bus = ac.createGain();
    bus.gain.value = vol * LEVEL[call];
    const p = ac.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan)) * 0.85;
    // far calls lose their highs
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 9000 - 7000 * Math.min(1, d / far);
    bus.connect(lp).connect(p).connect(this.out);
    const t = ac.currentTime + 0.02 + at;
    switch (call) {
      case 'cow': this.moo(ac, bus, t, 118 * pitch, 1.5); break;
      case 'buffalo': this.moo(ac, bus, t, 92 * pitch, 1.7); break;
      case 'goat': this.bleat(ac, bus, t, 430 * pitch, 0.75); break;
      case 'sheep': this.bleat(ac, bus, t, 300 * pitch, 0.85); break;
      case 'dog': { const n = 1 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) this.bark(ac, bus, t + i * (0.28 + Math.random() * 0.12), 300 * pitch); break; }
      case 'cat': this.meow(ac, bus, t, 560 * pitch); break;
      case 'chicken': { const n = 3 + Math.floor(Math.random() * 4); for (let i = 0; i < n; i++) this.cluck(ac, bus, t + i * (0.16 + Math.random() * 0.1), 330 * pitch * (i === n - 1 ? 1.5 : 1)); break; }
      case 'rooster': this.crow(ac, bus, t, 520 * pitch); break;
      case 'duck': { const n = 2 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) this.quack(ac, bus, t + i * 0.22, 230 * pitch); break; }
      case 'horse': this.neigh(ac, bus, t, 600 * pitch); break;
      case 'crow': { const n = 1 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) this.caw(ac, bus, t + i * 0.42, 560 * pitch); break; }
      case 'chirp': { const n = 2 + Math.floor(Math.random() * 5); for (let i = 0; i < n; i++) this.chirp(ac, bus, t + i * (0.09 + Math.random() * 0.12), 3200 * pitch * (0.85 + Math.random() * 0.4)); break; }
      case 'raptor': this.cry(ac, bus, t, 2300 * pitch); break;
      case 'parrot': { const n = 2 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) this.screech(ac, bus, t + i * 0.2, 1700 * pitch); break; }
    }
    // free the nodes after the longest call
    if (!this.offline) setTimeout(() => { try { bus.disconnect(); lp.disconnect(); p.disconnect(); } catch { /* gone */ } }, 4000);
    return true;
  }

  // ------------------------------------------------------------------ building blocks
  private env(ac: BaseAudioContext, t: number, a: number, hold: number, r: number, peak = 1): GainNode {
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.001, t + a + hold + r);
    return g;
  }

  /** A source (oscillator) through parallel band-pass formants into `dst`. */
  private formants(ac: BaseAudioContext, src: AudioNode, dst: AudioNode, fs: [number, number, number][]): BiquadFilterNode[] {
    const out: BiquadFilterNode[] = [];
    for (const [f, q, g] of fs) {
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = q;
      const gg = ac.createGain();
      gg.gain.value = g;
      src.connect(bp).connect(gg).connect(dst);
      out.push(bp);
    }
    return out;
  }

  private osc(ac: BaseAudioContext, type: OscillatorType, f: number, t: number, dur: number): OscillatorNode {
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  private noise(ac: BaseAudioContext, t: number, dur: number): AudioBufferSourceNode {
    const n = ac.createBufferSource();
    n.buffer = this.noiseBuf;
    n.loop = true;
    n.start(t, Math.random() * 0.5);
    n.stop(t + dur + 0.05);
    return n;
  }

  /** Vibrato / tremolo LFO onto a param. */
  private lfo(ac: BaseAudioContext, param: AudioParam, rate: number, depth: number, t: number, dur: number): void {
    const l = ac.createOscillator();
    l.frequency.value = rate;
    const g = ac.createGain();
    g.gain.value = depth;
    l.connect(g).connect(param);
    l.start(t);
    l.stop(t + dur + 0.05);
  }

  // ------------------------------------------------------------------ calls
  private moo(ac: BaseAudioContext, dst: AudioNode, t: number, f0: number, dur: number): void {
    const o = this.osc(ac, 'sawtooth', f0 * 0.85, t, dur);
    // "mmm" (closed mouth, low) -> "aaa" (open: pitch up) -> falls away
    o.frequency.linearRampToValueAtTime(f0 * 1.12, t + dur * 0.35);
    o.frequency.linearRampToValueAtTime(f0 * 0.95, t + dur * 0.8);
    o.frequency.linearRampToValueAtTime(f0 * 0.75, t + dur);
    this.lfo(ac, o.frequency, 5.5, f0 * 0.015, t, dur);
    const e = this.env(ac, t, 0.18, dur * 0.6, dur * 0.35, 0.9);
    const fm = this.formants(ac, o, e, [[300, 4, 1.4], [720, 6, 0.9], [2400, 8, 0.12]]);
    // the mouth opens: formant 2 rises
    fm[1].frequency.setValueAtTime(380, t);
    fm[1].frequency.linearRampToValueAtTime(800, t + dur * 0.4);
    fm[1].frequency.linearRampToValueAtTime(600, t + dur);
    e.connect(dst);
    // breath
    const n = this.noise(ac, t, dur);
    const ne = this.env(ac, t, 0.1, dur * 0.6, dur * 0.3, 0.05);
    const nb = ac.createBiquadFilter();
    nb.type = 'bandpass'; nb.frequency.value = 900; nb.Q.value = 1;
    n.connect(nb).connect(ne).connect(dst);
  }

  private bleat(ac: BaseAudioContext, dst: AudioNode, t: number, f0: number, dur: number): void {
    const o = this.osc(ac, 'sawtooth', f0, t, dur);
    o.frequency.linearRampToValueAtTime(f0 * 1.08, t + dur * 0.3);
    o.frequency.linearRampToValueAtTime(f0 * 0.9, t + dur);
    const e = this.env(ac, t, 0.04, dur * 0.65, dur * 0.3, 0.7);
    // the shaky "meh-eh-eh-eh": fast amplitude + pitch tremolo
    const trem = ac.createGain();
    trem.gain.value = 0.6;
    this.lfo(ac, trem.gain, 11, 0.4, t, dur);
    this.lfo(ac, o.frequency, 11, f0 * 0.04, t, dur);
    this.formants(ac, o, trem, [[700, 5, 1.2], [1800, 7, 0.6], [2900, 9, 0.2]]);
    trem.connect(e).connect(dst);
  }

  private bark(ac: BaseAudioContext, dst: AudioNode, t: number, f0: number): void {
    const dur = 0.16 + Math.random() * 0.06;
    const o = this.osc(ac, 'sawtooth', f0 * 1.3, t, dur);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.8, t + dur);
    const e = this.env(ac, t, 0.008, 0.03, dur, 1);
    this.formants(ac, o, e, [[620, 3, 1.3], [1250, 4, 0.8], [2600, 6, 0.25]]);
    const n = this.noise(ac, t, dur);
    const nb = ac.createBiquadFilter();
    nb.type = 'bandpass'; nb.frequency.value = 1100; nb.Q.value = 0.8;
    const ng = this.env(ac, t, 0.005, 0.02, dur * 0.6, 0.35);
    n.connect(nb).connect(ng).connect(dst);
    e.connect(dst);
  }

  private meow(ac: BaseAudioContext, dst: AudioNode, t: number, f0: number): void {
    const dur = 0.65 + Math.random() * 0.25;
    const o = this.osc(ac, 'sawtooth', f0 * 0.9, t, dur);
    o.frequency.linearRampToValueAtTime(f0 * 1.35, t + dur * 0.35);
    o.frequency.linearRampToValueAtTime(f0 * 0.85, t + dur);
    const e = this.env(ac, t, 0.05, dur * 0.55, dur * 0.4, 0.55);
    // "mi" -> "aa" -> "ow": the formants sweep
    const fm = this.formants(ac, o, e, [[900, 6, 1.0], [2200, 7, 0.6]]);
    fm[0].frequency.setValueAtTime(500, t);
    fm[0].frequency.linearRampToValueAtTime(1300, t + dur * 0.4);
    fm[0].frequency.linearRampToValueAtTime(700, t + dur);
    fm[1].frequency.setValueAtTime(2600, t);
    fm[1].frequency.linearRampToValueAtTime(1700, t + dur);
    e.connect(dst);
  }

  private cluck(ac: BaseAudioContext, dst: AudioNode, t: number, f0: number): void {
    const dur = 0.07;
    const o = this.osc(ac, 'square', f0, t, dur);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.7, t + dur);
    const e = this.env(ac, t, 0.004, 0.02, dur, 0.5);
    this.formants(ac, o, e, [[900, 4, 1], [2000, 5, 0.4]]);
    e.connect(dst);
  }

  private crow(ac: BaseAudioContext, dst: AudioNode, t: number, f0: number): void {
    // "ku-ku-ru-kuuuu": three short notes and a long falling one
    const notes: [number, number, number][] = [[0, 0.14, 1.0], [0.18, 0.14, 1.15], [0.36, 0.16, 1.25], [0.56, 0.85, 1.4]];
    for (const [dt, d, k] of notes) {
      const o = this.osc(ac, 'sawtooth', f0 * k, t + dt, d);
      o.frequency.setValueAtTime(f0 * k, t + dt);
      if (d > 0.5) o.frequency.linearRampToValueAtTime(f0 * k * 0.72, t + dt + d);
      this.lfo(ac, o.frequency, 28, f0 * 0.04, t + dt, d);
      const e = this.env(ac, t + dt, 0.02, d * 0.6, d * 0.35, 0.55);
      this.formants(ac, o, e, [[1100, 4, 1], [2500, 6, 0.5]]);
      e.connect(dst);
    }
  }

  private quack(ac: BaseAudioContext, dst: AudioNode, t: number, f0: number): void {
    const dur = 0.16;
    const o = this.osc(ac, 'sawtooth', f0 * 1.1, t, dur);
    o.frequency.linearRampToValueAtTime(f0 * 0.85, t + dur);
    const e = this.env(ac, t, 0.01, 0.06, dur * 0.8, 0.8);
    // nasal: narrow high formants
    this.formants(ac, o, e, [[1100, 9, 1.2], [2400, 10, 0.7], [3500, 10, 0.3]]);
    e.connect(dst);
  }

  private neigh(ac: BaseAudioContext, dst: AudioNode, t: number, f0: number): void {
    const dur = 1.3;
    const o = this.osc(ac, 'sawtooth', f0 * 1.5, t, dur);
    o.frequency.linearRampToValueAtTime(f0 * 1.7, t + 0.15);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.5, t + dur);
    this.lfo(ac, o.frequency, 16, f0 * 0.12, t, dur);
    const e = this.env(ac, t, 0.05, dur * 0.5, dur * 0.45, 0.6);
    this.formants(ac, o, e, [[900, 4, 1], [2000, 5, 0.6]]);
    e.connect(dst);
  }

  private caw(ac: BaseAudioContext, dst: AudioNode, t: number, f0: number): void {
    const dur = 0.3;
    const o = this.osc(ac, 'sawtooth', f0, t, dur);
    o.frequency.linearRampToValueAtTime(f0 * 0.82, t + dur);
    const e = this.env(ac, t, 0.015, 0.12, dur * 0.6, 0.65);
    // rough: noise + rattle (amplitude modulation at ~70 Hz)
    const rough = ac.createGain();
    rough.gain.value = 0.7;
    this.lfo(ac, rough.gain, 70, 0.3, t, dur);
    this.formants(ac, o, rough, [[1300, 5, 1.1], [2600, 6, 0.6]]);
    const n = this.noise(ac, t, dur);
    const nb = ac.createBiquadFilter();
    nb.type = 'bandpass'; nb.frequency.value = 1600; nb.Q.value = 2;
    const ng = ac.createGain();
    ng.gain.value = 0.25;
    n.connect(nb).connect(ng).connect(rough);
    rough.connect(e).connect(dst);
  }

  private chirp(ac: BaseAudioContext, dst: AudioNode, t: number, f: number): void {
    const dur = 0.05 + Math.random() * 0.06;
    const o = this.osc(ac, 'sine', f, t, dur);
    const up = Math.random() < 0.5;
    o.frequency.exponentialRampToValueAtTime(f * (up ? 1.45 : 0.7), t + dur);
    const e = this.env(ac, t, 0.006, dur * 0.4, dur * 0.6, 0.28);
    o.connect(e).connect(dst);
  }

  private cry(ac: BaseAudioContext, dst: AudioNode, t: number, f: number): void {
    // kite / eagle: a thin whistle that rises and trails off with a quaver
    const dur = 1.1;
    const o = this.osc(ac, 'triangle', f * 0.8, t, dur);
    o.frequency.linearRampToValueAtTime(f * 1.05, t + 0.2);
    o.frequency.linearRampToValueAtTime(f * 0.75, t + dur);
    this.lfo(ac, o.frequency, 9, f * 0.03, t, dur);
    const e = this.env(ac, t, 0.05, 0.35, dur * 0.6, 0.3);
    o.connect(e).connect(dst);
  }

  private screech(ac: BaseAudioContext, dst: AudioNode, t: number, f: number): void {
    const dur = 0.14;
    const o = this.osc(ac, 'sawtooth', f, t, dur);
    o.frequency.linearRampToValueAtTime(f * 1.3, t + dur * 0.5);
    o.frequency.linearRampToValueAtTime(f * 0.9, t + dur);
    const e = this.env(ac, t, 0.01, 0.05, dur * 0.7, 0.35);
    this.formants(ac, o, e, [[2200, 6, 1], [3600, 7, 0.5]]);
    e.connect(dst);
  }

  dispose(): void {
    if (this.ctx instanceof AudioContext) void this.ctx.close();
    this.ctx = null;
  }
}

/** Which call a land animal makes (null = none). */
export function callOfSpecies(sp: string): Call | null {
  switch (sp) {
    case 'cow': return 'cow';
    case 'buffalo': return 'buffalo';
    case 'goat': return 'goat';
    case 'sheep': return 'sheep';
    case 'dog': return 'dog';
    case 'cat': return 'cat';
    case 'chicken': return 'chicken';
    case 'duck': return 'duck';
    case 'horse': return 'horse';
    case 'peacock': return 'raptor';
    default: return null;
  }
}

/** Which call a flying bird makes. */
export function callOfBird(name: string): Call {
  switch (name) {
    case 'crow': return 'crow';
    case 'kite': case 'eagle': return 'raptor';
    case 'parrot': case 'hornbill': return 'parrot';
    default: return 'chirp';
  }
}

/**
 * Picks who calls and when: every animal / bird near the listener has its own random pause between calls (a cow moos every
 * 20-60 s, a dog barks every 8-30 s, small birds chirp often). Roosters crow around dawn. Calls are panned by the camera's right vector.
 */
export class AnimalCallDriver {
  readonly sounds = new AnimalSounds();
  private next = new WeakMap<object, number>();
  private birdNext = new Map<number, number>();
  private t = 0;
  private acc = 0;
  /** Calls played so far (tests). */
  played = 0;

  private pause(c: Call): number {
    const r = Math.random();
    switch (c) {
      case 'cow': case 'buffalo': return 20 + r * 45;
      case 'goat': case 'sheep': return 12 + r * 30;
      case 'dog': return 8 + r * 25;
      case 'cat': return 25 + r * 50;
      case 'chicken': return 6 + r * 14;
      case 'duck': return 7 + r * 15;
      case 'horse': return 30 + r * 60;
      case 'crow': return 6 + r * 16;
      case 'raptor': return 25 + r * 40;
      case 'parrot': return 6 + r * 12;
      default: return 3 + r * 8;
    }
  }

  /**
   * dt s; listener at (lx, ly, lz) with right vector (rx, rz); `hours` 0..24 (time of day);
   * animals = land animals ({ sp, x, y, z, state }); birds = a visitor over flying birds near the listener.
   */
  update(
    dt: number, lx: number, ly: number, lz: number, rx: number, rz: number, hours: number,
    animals: readonly { sp: string; x: number; y: number; z: number; state: string; scale?: number }[],
    birds: ((fn: (i: number, kind: string, x: number, y: number, z: number) => void) => void) | null,
  ): void {
    this.t += dt;
    this.acc += dt;
    if (this.acc < 0.3) return;
    this.acc = 0;
    let budget = 2; // at most two new calls per tick (a farm yard is not a choir)
    const call = (key: object | number, c: Call, x: number, y: number, z: number, pitch: number): void => {
      if (budget <= 0) return;
      const d = Math.hypot(x - lx, y - ly, z - lz);
      if (d > FAR[c]) return;
      const nt = typeof key === 'number' ? this.birdNext.get(key) : this.next.get(key);
      if (nt === undefined) {
        // first time seen: start at a random point of its pause, so a herd does not call all at once
        const v = this.t + Math.random() * this.pause(c);
        if (typeof key === 'number') this.birdNext.set(key, v); else this.next.set(key, v);
        return;
      }
      if (this.t < nt) return;
      const v = this.t + this.pause(c);
      if (typeof key === 'number') this.birdNext.set(key, v); else this.next.set(key, v);
      const pan = d > 0.5 ? ((x - lx) * rx + (z - lz) * rz) / d : 0;
      if (this.sounds.play(c, d, pan, pitch)) { budget--; this.played++; }
    };
    const dawn = hours > 4.8 && hours < 7.5;
    const night = hours < 5 || hours > 19.5;
    for (const a of animals) {
      if (a.state === 'dead') continue;
      let c = callOfSpecies(a.sp);
      if (!c) continue;
      if (c === 'chicken' && dawn && Math.random() < 0.35) c = 'rooster';
      if (night && c !== 'dog' && c !== 'cat') continue; // the yard sleeps; dogs and cats do not
      const sc = a.scale ?? 1;
      call(a, c, a.x, a.y, a.z, (0.9 + Math.random() * 0.2) / Math.sqrt(Math.max(0.5, sc)));
    }
    if (birds && !night) {
      birds((i, kind, x, y, z) => call(i, callOfBird(kind), x, y, z, 0.92 + Math.random() * 0.16));
    }
  }

  dispose(): void {
    this.sounds.dispose();
  }
}
