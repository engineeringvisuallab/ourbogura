import type { Dialogue } from './Dialogues';
import { Speech } from './Speech';

const FONT = "'Noto Sans Bengali', 'Hind Siliguri', system-ui, sans-serif";
const DONE_KEY = 'spokenEnglish.done';

export function doneSet(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
function markDone(id: string): void {
  try {
    const s = doneSet();
    s.add(id);
    localStorage.setItem(DONE_KEY, JSON.stringify([...s]));
  } catch { /* storage blocked */ }
}

const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>): void => void Object.assign(el.style, s);

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  b.title = title;
  css(b, {
    font: `600 14px/1 ${FONT}`, padding: '7px 10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.25)',
    background: 'rgba(255,255,255,0.08)', color: '#fff', cursor: 'pointer', touchAction: 'manipulation',
  });
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

/**
 * The dialogue window: top-centre of the screen, shows the conversation as chat bubbles, says each line aloud and moves on by itself.
 * After a "You" line it waits a little longer and asks the child to say the line too ("Now you say it!").
 */
export class DialogueBox {
  private el = document.createElement('div');
  private head = document.createElement('div');
  private list = document.createElement('div');
  private hint = document.createElement('div');
  private bPause: HTMLButtonElement;
  private bSlow: HTMLButtonElement;
  private d: Dialogue | null = null;
  private i = 0;
  private paused = false;
  private run = 0;
  private cur: { cancel: () => void } | null = null;
  private onEnd: (() => void) | null = null;

  constructor(private speech: Speech, private isMuted: () => boolean) {
    css(this.el, {
      position: 'fixed', top: '96px', left: '50%', transform: 'translateX(-50%)', width: 'min(600px, 94vw)', maxHeight: '46vh',
      display: 'none', flexDirection: 'column', background: 'rgba(10,22,34,0.92)', color: '#fff', borderRadius: '14px',
      boxShadow: '0 6px 24px rgba(0,0,0,0.45)', border: '1px solid rgba(255,255,255,0.15)', zIndex: '60', font: `400 15px/1.45 ${FONT}`,
      overflow: 'hidden', pointerEvents: 'auto',
    });
    css(this.head, { padding: '8px 12px', background: 'rgba(14,165,233,0.25)', fontWeight: '700' });
    css(this.list, { padding: '8px 12px', overflowY: 'auto', flex: '1', display: 'flex', flexDirection: 'column', gap: '6px' });
    css(this.hint, { padding: '2px 12px', color: '#fde047', fontWeight: '600', minHeight: '20px', fontSize: '14px' });
    const bar = document.createElement('div');
    css(bar, { display: 'flex', gap: '6px', padding: '8px 12px', flexWrap: 'wrap', borderTop: '1px solid rgba(255,255,255,0.1)' });
    this.bPause = button('⏸ Pause', 'থামাও / চালাও', () => this.togglePause());
    this.bSlow = button('🐢 Slow', 'ধীরে বলো', () => {
      this.speech.slow = !this.speech.slow;
      this.bSlow.style.background = this.speech.slow ? 'rgba(34,197,94,0.45)' : 'rgba(255,255,255,0.08)';
    });
    bar.append(
      button('⏮', 'আগের লাইন', () => this.jump(this.i - 1)),
      this.bPause,
      button('🔁 Repeat', 'আবার শোনো', () => this.jump(this.i)),
      button('⏭', 'পরের লাইন', () => this.jump(this.i + 1)),
      this.bSlow,
      button('✕ Close', 'বন্ধ করো', () => this.close()),
    );
    this.el.append(this.head, this.list, this.hint, bar);
    // typing / clicking inside the box must not move the player
    this.el.addEventListener('keydown', (e) => e.stopPropagation());
    this.el.addEventListener('mousedown', (e) => e.stopPropagation());
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.body.appendChild(this.el);
  }

  get open(): boolean {
    return this.d !== null;
  }

  get current(): Dialogue | null {
    return this.d;
  }

  play(d: Dialogue, onEnd?: () => void): void {
    this.close();
    this.d = d;
    this.onEnd = onEnd ?? null;
    this.i = 0;
    this.paused = false;
    this.bPause.textContent = '⏸ Pause';
    const kind = d.kind === 'site' ? '🏗️ Site visit' : d.kind === 'meeting' ? '👷 Engineering meeting' : '🗣️ Spoken English';
    this.head.innerHTML = '';
    const t = document.createElement('div');
    t.textContent = `${kind} · ${d.kind === 'everyday' ? d.title : d.title.replace(/^(Site visit|Meeting):\s*/, '')}`;
    const bn = document.createElement('div');
    bn.textContent = d.bn;
    css(bn, { fontWeight: '400', fontSize: '13px', opacity: '0.85' });
    this.head.append(t, bn);
    this.list.innerHTML = '';
    this.el.style.display = 'flex';
    void this.loop();
  }

  close(): void {
    const had = this.d !== null;
    this.run++;
    this.cur?.cancel();
    this.cur = null;
    this.speech.stop();
    this.d = null;
    this.el.style.display = 'none';
    const cb = this.onEnd;
    this.onEnd = null;
    if (had) cb?.();
  }

  private togglePause(): void {
    this.paused = !this.paused;
    this.bPause.textContent = this.paused ? '▶ Play' : '⏸ Pause';
    if (this.paused) {
      this.run++;
      this.cur?.cancel();
      this.hint.textContent = '';
    } else void this.loop();
  }

  private jump(to: number): void {
    if (!this.d) return;
    this.i = Math.max(0, Math.min(to, this.d.lines.length));
    this.run++;
    this.cur?.cancel();
    this.paused = false;
    this.bPause.textContent = '⏸ Pause';
    void this.loop();
  }

  private render(): void {
    if (!this.d) return;
    this.list.innerHTML = '';
    const upto = Math.min(this.i, this.d.lines.length - 1);
    for (let k = 0; k <= upto; k++) {
      const l = this.d.lines[k];
      const row = document.createElement('div');
      css(row, {
        alignSelf: l.you ? 'flex-end' : 'flex-start', maxWidth: '86%', padding: '6px 10px', borderRadius: '12px',
        background: l.you ? 'rgba(34,197,94,0.28)' : 'rgba(255,255,255,0.1)',
        border: k === upto ? '2px solid #fde047' : '2px solid transparent', opacity: k === upto ? '1' : '0.75',
      });
      const who = document.createElement('div');
      who.textContent = l.you ? '🧒 You' : `🧑 ${l.who}`;
      css(who, { fontSize: '12px', fontWeight: '700', color: l.you ? '#86efac' : '#7dd3fc' });
      const tx = document.createElement('div');
      tx.textContent = l.text;
      css(tx, { fontSize: '16px' });
      row.append(who, tx);
      this.list.appendChild(row);
    }
    this.list.scrollTop = this.list.scrollHeight;
  }

  private wait(ms: number, my: number): Promise<boolean> {
    return new Promise((r) => {
      const t = window.setTimeout(() => r(my === this.run), ms);
      this.cur = { cancel: () => { window.clearTimeout(t); r(false); } };
    });
  }

  private async loop(): Promise<void> {
    const my = ++this.run;
    while (this.d && !this.paused && my === this.run) {
      const d = this.d;
      if (this.i >= d.lines.length) {
        markDone(d.id);
        this.hint.textContent = '✅ Well done! Dialogue complete. (শেষ — খুব ভালো!)';
        if (!(await this.wait(3500, my))) return;
        this.close();
        return;
      }
      const l = d.lines[this.i];
      this.render();
      this.hint.textContent = l.you ? '🎤 Listen, then say it! (শুনে তুমিও বলো)' : '';
      const s = this.speech.speak(l.who, l.text, this.isMuted());
      this.cur = s;
      await s.done;
      if (my !== this.run) return;
      // the child's turn to repeat the line aloud
      const gap = l.you ? 1200 + Speech.readTime(l.text) * 900 : 500;
      if (l.you) this.hint.textContent = '🎤 Your turn: say it now! (এবার তুমি বলো)';
      if (!(await this.wait(gap, my))) return;
      this.i++;
    }
  }
}
