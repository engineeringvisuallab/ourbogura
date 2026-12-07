// PEOPLE TALK (Roktim 2026-12-07: "manuser real voice"): people near the player speak with their own voice, through the browser's
// speech engine (no recorded files, nothing third-party): every person gets a fixed pitch and pace from their id, so the same man always
// sounds the same and two men never sound alike. A Bangla voice (bn-BD / bn-IN) says the Bangla line; without one, an Indian-English or any
// English voice says the same line in Banglish (closer to the real sound than silence). The volume falls with the distance.
//  - walkers near you greet you, ask the way, comment on the weather / traffic
//  - people running from gunfire or a car shout ("bachao!", "palao!")
//  - police at the thana and soldiers at the cantonment challenge you
// The line is also shown at the bottom of the screen with who said it.
import type { Person } from '../people/Person';

type Line = [bn: string, latin: string];

const GREET: Line[] = [
  ['আসসালামু আলাইকুম ভাই।', 'Assalamu alaikum bhai.'],
  ['কী খবর ভাই, ভালো আছেন?', 'Ki khobor bhai, bhalo achen?'],
  ['ভাই, সাতমাথা কোন দিকে?', 'Bhai, Satmatha kon dike?'],
  ['আজকে গরম অনেক বেশি।', 'Ajke gorom onek beshi.'],
  ['রাস্তায় আজ খুব জ্যাম।', 'Rastay aj khub jam.'],
  ['বগুড়ার দই খেয়েছেন নাকি?', 'Bogurar doi kheyechen naki?'],
  ['চলেন, এক কাপ চা খাই।', 'Cholen, ek cup cha khai.'],
  ['একটু সরে দাঁড়ান ভাই।', 'Ektu shore daran bhai.'],
  ['মাছের দাম আবার বেড়ে গেছে।', 'Macher dam abar bere geche.'],
  ['ভাই, রিকশা পাওয়া যাবে কোথায়?', 'Bhai, rickshaw pawa jabe kothay?'],
  ['আজ বৃষ্টি হতে পারে।', 'Aj brishti hote pare.'],
  ['কোথায় যাচ্ছেন ভাই?', 'Kothay jacchen bhai?'],
];
const SCARED: Line[] = [
  ['বাঁচাও! বাঁচাও!', 'Bachao! Bachao!'],
  ['পালাও! গুলি করছে!', 'Palao! Guli korche!'],
  ['আল্লাহ রে! সরে যাও!', 'Allah re! Shore jao!'],
  ['পুলিশ! পুলিশ ডাকো!', 'Police! Police dako!'],
  ['এই! গাড়ি দেখে চালান!', 'Ei! Gari dekhe chalan!'],
];
const POLICE: Line[] = [
  ['এই যে, কোথায় যাচ্ছেন?', 'Ei je, kothay jacchen?'],
  ['থানার ভেতরে যাওয়া নিষেধ।', 'Thanar bhetore jawa nishedh.'],
  ['কাগজপত্র ঠিক আছে তো?', 'Kagojpotro thik ache to?'],
  ['ঝামেলা করবেন না, চলে যান।', 'Jhamela korben na, chole jan.'],
];
const ARMY: Line[] = [
  ['থামুন! এটা সেনানিবাস এলাকা।', 'Thamun! Eta shenanibash elaka.'],
  ['পরিচয়পত্র দেখান।', 'Porichoypotro dekhan.'],
  ['অনুমতি ছাড়া ভেতরে ঢোকা নিষেধ।', 'Onumoti chhara bhetore dhoka nishedh.'],
  ['সোজা হয়ে দাঁড়ান!', 'Shoja hoye daran!'],
];

export interface StreetVoicesDeps {
  people: () => readonly Person[];
  /** The player's WORLD position. */
  player: () => { x: number; y: number; z: number };
  /** Another voice line (the guide / announcements) is playing: stay quiet. */
  busy: () => boolean;
  muted: () => boolean;
  show: (text: string) => void;
}

export class StreetVoices {
  private bnVoice: SpeechSynthesisVoice | null = null;
  private latinVoice: SpeechSynthesisVoice | null = null;
  private next = 4;
  private shoutNext = 0;
  private said = new Map<number, number>();
  private t = 0;
  private wasFleeing = new Set<number>();

  constructor(private d: StreetVoicesDeps) {
    if (!('speechSynthesis' in window)) return;
    const pick = (): void => {
      const vs = speechSynthesis.getVoices();
      this.bnVoice = vs.find((v) => v.lang.toLowerCase().startsWith('bn')) ?? null;
      // (a male-sounding English voice is closest; Indian English first)
      this.latinVoice = vs.find((v) => v.lang.toLowerCase() === 'en-in') ?? vs.find((v) => /male|david|ravi|hemant/i.test(v.name) && v.lang.startsWith('en')) ?? vs.find((v) => v.lang.startsWith('en')) ?? null;
    };
    pick();
    speechSynthesis.addEventListener('voiceschanged', pick);
  }

  update(dt: number): void {
    this.t += dt;
    this.next -= dt;
    this.shoutNext -= dt;
    const pl = this.d.player();
    let near: Person | null = null, nd = 1e9;
    for (const p of this.d.people()) {
      if (p.dead || p.vehicle) continue;
      const dist = Math.hypot(p.world.x - pl.x, p.world.z - pl.z);
      // a person who just started to run away shouts once
      const fleeing = p.task === 'flee' || p.task === 'attack';
      if (fleeing && !this.wasFleeing.has(p.id) && dist < 35 && this.shoutNext <= 0 && p.role === 'civilian') {
        this.wasFleeing.add(p.id);
        this.shoutNext = 2.5;
        this.say(p, SCARED, dist, 'পথচারী', true);
      } else if (!fleeing) this.wasFleeing.delete(p.id);
      if (fleeing || dist > 9 || dist >= nd) continue;
      if ((this.said.get(p.id) ?? -1e9) > this.t - 40) continue; // one line per person every 40 s at most
      near = p;
      nd = dist;
    }
    if (near && this.next <= 0) {
      this.next = 6 + Math.random() * 8;
      const lines = near.role === 'police' ? POLICE : near.role === 'soldier' ? ARMY : GREET;
      this.say(near, lines, nd, near.role === 'police' ? 'পুলিশ' : near.role === 'soldier' ? 'সৈনিক' : 'পথচারী', false);
    }
  }

  private say(p: Person, lines: Line[], dist: number, who: string, urgent: boolean): void {
    if (this.d.muted() || (!urgent && this.d.busy())) return;
    this.said.set(p.id, this.t);
    const line = lines[Math.floor(Math.random() * lines.length)];
    this.d.show(`🗣 ${who}: ${line[0]}`);
    if (!('speechSynthesis' in window)) return;
    const v = this.bnVoice ?? this.latinVoice;
    if (!v) return;
    if (urgent) speechSynthesis.cancel();
    else if (speechSynthesis.speaking) return;
    const u = new SpeechSynthesisUtterance(this.bnVoice ? line[0] : line[1]);
    u.voice = v;
    u.lang = v.lang;
    // each person's own voice: pitch and pace from the id (deep - high, slow - quick); shouting is higher and faster
    const h = ((p.id * 2654435761) >>> 0) / 4294967296;
    const h2 = ((p.id * 40503 + 17) % 1000) / 1000;
    u.pitch = Math.max(0.1, (0.62 + h * 0.5) * (urgent ? 1.25 : 1));
    u.rate = (0.88 + h2 * 0.24) * (urgent ? 1.2 : 1);
    u.volume = Math.max(0.15, Math.min(1, 1.15 - dist / 30));
    speechSynthesis.speak(u);
  }
}
