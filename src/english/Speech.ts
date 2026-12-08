/**
 * English voice for the dialogues: the browser's own speech engine (no files needed, works offline on most devices).
 * Every speaker gets one fixed English voice; the player ("You") gets a brighter pitch so it sounds like a young learner.
 * When no English voice exists, or sound is off, speak() just waits for a reading time (the text stays on screen).
 */
export class Speech {
  private voices: SpeechSynthesisVoice[] = [];
  private bySpeaker = new Map<string, { v: SpeechSynthesisVoice | null; pitch: number }>();
  private readonly ok = typeof window !== 'undefined' && 'speechSynthesis' in window;
  slow = false;

  constructor() {
    if (!this.ok) return;
    const pick = (): void => {
      const all = speechSynthesis.getVoices().filter((v) => /^en([-_]|$)/i.test(v.lang));
      // nicer voices first (Google / Microsoft natural / Apple enhanced), then en-GB / en-US / en-IN, then the rest
      const score = (v: SpeechSynthesisVoice): number =>
        (/natural|neural|google|enhanced|premium/i.test(v.name) ? 0 : 10) + (/en[-_](gb|us)/i.test(v.lang) ? 0 : /en[-_]in/i.test(v.lang) ? 2 : 4);
      this.voices = all.sort((a, b) => score(a) - score(b));
      this.bySpeaker.clear();
    };
    pick();
    speechSynthesis.addEventListener('voiceschanged', pick);
  }

  get available(): boolean {
    return this.ok && this.voices.length > 0;
  }

  private voiceFor(who: string): { v: SpeechSynthesisVoice | null; pitch: number } {
    let e = this.bySpeaker.get(who);
    if (!e) {
      const you = who === 'You';
      let h = 0;
      for (const c of who) h = (h * 31 + c.charCodeAt(0)) >>> 0;
      const n = this.voices.length;
      // "You" always uses the best voice; others are spread over the next voices so two speakers rarely sound the same
      const v = n === 0 ? null : you ? this.voices[0] : this.voices[n === 1 ? 0 : 1 + (h % (n - 1))];
      e = { v, pitch: you ? 1.25 : 0.9 + (h % 5) * 0.06 };
      this.bySpeaker.set(who, e);
    }
    return e;
  }

  /** Reading time of a line (s) when it is not spoken. */
  static readTime(text: string): number {
    return 1.2 + text.length * 0.065;
  }

  /** Says the line; resolves when it is finished (or cancelled). `muted` = show only, wait the reading time. */
  speak(who: string, text: string, muted: boolean): { done: Promise<void>; cancel: () => void } {
    let cancelled = false;
    let timer = 0;
    let resolve: () => void = () => undefined;
    const done = new Promise<void>((r) => (resolve = r));
    const finish = (): void => {
      window.clearTimeout(timer);
      resolve();
    };
    if (muted || !this.available) {
      timer = window.setTimeout(finish, Speech.readTime(text) * 1000 * (this.slow ? 1.3 : 1));
      return { done, cancel: () => { cancelled = true; finish(); } };
    }
    const u = new SpeechSynthesisUtterance(text.replace(/\(phone\)|\(intercom\)/gi, ''));
    const { v, pitch } = this.voiceFor(who);
    if (v) u.voice = v;
    u.lang = v?.lang ?? 'en-US';
    u.pitch = pitch;
    u.rate = this.slow ? 0.72 : 0.9;
    u.onend = finish;
    u.onerror = finish;
    // some engines never fire onend: a generous safety timer
    timer = window.setTimeout(finish, (Speech.readTime(text) * 2.2 + 4) * 1000);
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    return {
      done,
      cancel: () => {
        if (cancelled) return;
        cancelled = true;
        try { speechSynthesis.cancel(); } catch { /* ignore */ }
        finish();
      },
    };
  }

  stop(): void {
    if (this.ok) try { speechSynthesis.cancel(); } catch { /* ignore */ }
  }
}
