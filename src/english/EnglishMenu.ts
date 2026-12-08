import { allDialogues, type Dialogue } from './Dialogues';
import { doneSet } from './DialogueBox';

const FONT = "'Noto Sans Bengali', 'Hind Siliguri', system-ui, sans-serif";
const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>): void => void Object.assign(el.style, s);

/**
 * The "Spoken English" library: every dialogue, grouped (Hospital, Mall, Lift ... Meetings, Site visits), with a search box.
 * A tick shows the dialogues the child has already finished.
 */
export class EnglishMenu {
  private el = document.createElement('div');
  private body = document.createElement('div');
  private search = document.createElement('input');
  private nearBox = document.createElement('div');
  private near: string[] = [];

  constructor(private onPick: (d: Dialogue) => void) {
    css(this.el, {
      position: 'fixed', inset: '5vh 0 auto 0', margin: '0 auto', width: 'min(760px, 96vw)', maxHeight: '88vh', display: 'none',
      flexDirection: 'column', background: 'rgba(10,22,34,0.96)', color: '#fff', borderRadius: '14px', zIndex: '61',
      boxShadow: '0 8px 30px rgba(0,0,0,0.5)', border: '1px solid rgba(255,255,255,0.15)', font: `400 14px/1.4 ${FONT}`, overflow: 'hidden',
    });
    const top = document.createElement('div');
    css(top, { display: 'flex', gap: '8px', alignItems: 'center', padding: '10px 12px', background: 'rgba(14,165,233,0.25)' });
    const h = document.createElement('div');
    h.innerHTML = '<b>🗣️ Spoken English</b> <span style="opacity:.8">— খেলতে খেলতে ইংরেজি বলা শিখি</span>';
    css(h, { flex: '1' });
    this.search.placeholder = 'Search: hospital, lift, fuel, meeting...';
    css(this.search, { flex: '1', minWidth: '120px', padding: '6px 8px', borderRadius: '8px', border: 'none', font: `400 14px ${FONT}` });
    this.search.addEventListener('input', () => this.fill());
    const x = document.createElement('button');
    x.textContent = '✕';
    css(x, { font: `700 16px ${FONT}`, background: 'none', color: '#fff', border: 'none', cursor: 'pointer', padding: '4px 8px' });
    x.addEventListener('click', () => this.hide());
    top.append(h, this.search, x);
    css(this.nearBox, { padding: '6px 12px', display: 'none', background: 'rgba(250,204,21,0.15)' });
    css(this.body, { overflowY: 'auto', padding: '8px 12px 14px' });
    this.el.append(top, this.nearBox, this.body);
    for (const ev of ['keydown', 'keyup', 'mousedown', 'pointerdown', 'wheel'] as const) this.el.addEventListener(ev, (e) => e.stopPropagation());
    document.body.appendChild(this.el);
  }

  get open(): boolean {
    return this.el.style.display !== 'none';
  }

  show(): void {
    try { document.exitPointerLock?.(); } catch { /* ignore */ }
    this.el.style.display = 'flex';
    this.fill();
  }

  hide(): void {
    this.el.style.display = 'none';
  }

  toggle(): void {
    if (this.open) this.hide();
    else this.show();
  }

  /** Tags of the everyday place the player stands at (hospital, mall ...): those dialogues are listed first as "Near you". */
  setNear(tags: string[]): void {
    this.near = tags;
    if (this.open) this.fill();
  }

  private item(d: Dialogue, done: Set<string>): HTMLElement {
    const b = document.createElement('button');
    b.textContent = `${done.has(d.id) ? '✅ ' : ''}${d.title.includes(':') ? d.title.split(':').slice(1).join(':').trim() : d.title}`;
    b.title = d.bn;
    css(b, {
      textAlign: 'left', font: `500 13px/1.3 ${FONT}`, padding: '6px 8px', borderRadius: '8px', cursor: 'pointer', color: '#fff',
      background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.12)',
    });
    b.addEventListener('click', () => { this.hide(); this.onPick(d); });
    return b;
  }

  private section(name: string, items: Dialogue[], done: Set<string>): void {
    if (!items.length) return;
    const h = document.createElement('div');
    const n = items.filter((d) => done.has(d.id)).length;
    h.textContent = `${name}  (${n}/${items.length})`;
    css(h, { fontWeight: '700', margin: '10px 0 4px', color: '#7dd3fc' });
    const g = document.createElement('div');
    css(g, { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '5px' });
    for (const d of items) g.appendChild(this.item(d, done));
    this.body.append(h, g);
  }

  private fill(): void {
    const all = allDialogues();
    const done = doneSet();
    const q = this.search.value.trim().toLowerCase();
    const match = (d: Dialogue): boolean => !q || `${d.title} ${d.bn} ${d.tags.join(' ')}`.toLowerCase().includes(q);
    this.body.innerHTML = '';
    this.nearBox.innerHTML = '';
    const near = this.near.length ? all.everyday.filter((d) => d.tags.some((t) => this.near.includes(t))) : [];
    this.nearBox.style.display = near.length && !q ? 'block' : 'none';
    if (near.length && !q) {
      const h = document.createElement('div');
      h.textContent = '📍 Near you (এখানে যা কাজে লাগবে)';
      css(h, { fontWeight: '700', marginBottom: '4px', color: '#fde047' });
      const g = document.createElement('div');
      css(g, { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '5px' });
      for (const d of near) g.appendChild(this.item(d, done));
      this.nearBox.append(h, g);
    }
    const groups = new Map<string, Dialogue[]>();
    for (const d of all.everyday.filter(match)) {
      const list = groups.get(d.group) ?? [];
      list.push(d);
      groups.set(d.group, list);
    }
    for (const [g, items] of groups) this.section(g, items, done);
    this.section('👷 Engineering meetings', all.meetings.filter(match), done);
    this.section('🏗️ Site visits (play them, or visit an engineering site)', all.sites.filter(match), done);
    if (!this.body.childElementCount) this.body.textContent = 'Nothing found. (কিছু পাওয়া যায়নি)';
  }
}
