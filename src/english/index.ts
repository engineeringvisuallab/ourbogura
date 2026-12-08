import * as THREE from 'three';
import { PersonModel, ENGINEER_LOOK } from '../people';
import { forSite, siteDialogueFor, type Dialogue } from './Dialogues';
import { DialogueBox } from './DialogueBox';
import { EnglishMenu } from './EnglishMenu';
import { Speech } from './Speech';
import { gameSites, type EnglishSite } from './sites';
import { Config } from '../core/Config';

export type { EnglishSite } from './sites';

/**
 * SPOKEN ENGLISH (self-contained module, both games).
 *  - "🗣️ English" button (or the ` key): a library of 150+ everyday dialogues (hospital, mall, lift, fuel station ...),
 *    20 engineering meetings and 30 site-visit talks. Every line is shown as text AND spoken (browser English voice).
 *  - Engineering sites: when the player walks onto one, an engineer appears in front of him and the site-visit talk starts by itself:
 *    "Assalamualaikum! Welcome to <site>." then question and answer. Every visit to the same site gives a different talk.
 *  - Everyday places (hospital, mall, station ...): a small chip suggests the dialogues for that place.
 *
 * Hook: ONE call in main.ts, `installSpokenEnglish(engine)`. Sites come from ./sites.ts (the game's own site lists, read at run time,
 * so sites added there later are picked up) plus anything registered with registerEnglishSite() / window.__spokenEnglish.registerSite().
 */

/** What this module needs from the game engine (both games' Engine have these). */
export interface EnglishHost {
  world: { root: THREE.Object3D; terrain: { heightAt(x: number, z: number): number } };
  player: { getWorldPosition(out: THREE.Vector3): THREE.Vector3; inVehicle?: boolean };
  voice?: { isMuted: boolean };
}

const extraSites: EnglishSite[] = [];
let addSiteHook: ((s: EnglishSite) => void) | null = null;

/** Other code can add an engineering site (or an everyday place) at any time. */
export function registerEnglishSite(s: EnglishSite): void {
  extraSites.push(s);
  addSiteHook?.(s);
}

const VISITS_KEY = 'spokenEnglish.visits';
function visits(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(VISITS_KEY) ?? '{}') as Record<string, number>; } catch { return {}; }
}
function addVisit(id: string): number {
  const v = visits();
  const n = v[id] ?? 0;
  v[id] = n + 1;
  try { localStorage.setItem(VISITS_KEY, JSON.stringify(v)); } catch { /* ignore */ }
  return n;
}

/** Distance (m) from the point to the site's zone: <= 0 means inside. */
function zoneDist(s: EnglishSite, x: number, z: number): number {
  if (s.rect) {
    const dx = Math.max(s.rect.x0 - x, 0, x - s.rect.x1);
    const dz = Math.max(s.rect.z0 - z, 0, z - s.rect.z1);
    const inside = dx === 0 && dz === 0;
    return inside ? -Math.min(x - s.rect.x0, s.rect.x1 - x, z - s.rect.z0, s.rect.z1 - z) : Math.hypot(dx, dz);
  }
  return Math.hypot(x - s.x, z - s.z) - (s.r ?? 120);
}

export function installSpokenEnglish(host: EnglishHost): void {
  const speech = new Speech();
  const muted = (): boolean => host.voice?.isMuted ?? false;
  const box = new DialogueBox(speech, muted);
  const menu = new EnglishMenu((d) => {
    if (d.kind === 'site') box.play(forSite(d, 'our engineering site'));
    else box.play(d);
  });

  // ---- the on-screen button + chip -------------------------------------------------------------------------------------------------
  const btn = document.createElement('button');
  btn.textContent = '🗣️ English';
  btn.title = 'Spoken English (` key)';
  Object.assign(btn.style, {
    position: 'fixed', left: '8px', top: '42%', zIndex: '59', font: "700 13px 'Noto Sans Bengali', system-ui, sans-serif",
    padding: '7px 9px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.3)', background: 'rgba(14,165,233,0.85)',
    color: '#fff', cursor: 'pointer', touchAction: 'manipulation',
  } satisfies Partial<CSSStyleDeclaration>);
  btn.addEventListener('click', (e) => { e.stopPropagation(); menu.toggle(); });
  btn.addEventListener('pointerdown', (e) => e.stopPropagation());
  const chip = document.createElement('div');
  Object.assign(chip.style, {
    position: 'fixed', left: '8px', top: 'calc(42% + 40px)', zIndex: '59', maxWidth: '220px', display: 'none',
    font: "500 12px/1.3 'Noto Sans Bengali', system-ui, sans-serif", padding: '6px 8px', borderRadius: '10px',
    background: 'rgba(250,204,21,0.92)', color: '#111', cursor: 'pointer',
  } satisfies Partial<CSSStyleDeclaration>);
  chip.addEventListener('click', (e) => { e.stopPropagation(); menu.show(); });
  chip.addEventListener('pointerdown', (e) => e.stopPropagation());
  document.body.append(btn, chip);
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Backquote') return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    menu.toggle();
  });

  // ---- sites -------------------------------------------------------------------------------------------------------------------------
  let sites: EnglishSite[] = [];
  const reload = (): void => {
    try { sites = [...gameSites(), ...extraSites]; } catch (err) { console.warn('[english] sites', err); sites = [...extraSites]; }
  };
  reload();
  addSiteHook = () => reload();
  (window as unknown as { __spokenEnglish: unknown }).__spokenEnglish = {
    registerSite: registerEnglishSite,
    reloadSites: reload,
    openMenu: () => menu.show(),
    sites: () => sites,
  };

  // ---- the engineer who stands at the site and talks -----------------------------------------------------------------------------
  let npc: PersonModel | null = null;
  const pw = new THREE.Vector3();
  const removeNpc = (): void => {
    if (!npc) return;
    npc.root.removeFromParent();
    try { npc.dispose(); } catch { /* ignore */ }
    npc = null;
  };
  const spawnNpc = (s: EnglishSite): void => {
    removeNpc();
    try {
      host.player.getWorldPosition(pw);
      // 3 m from the player, on the side towards the site centre
      let dx = s.x - pw.x, dz = s.z - pw.z;
      const l = Math.hypot(dx, dz);
      if (l < 1) { dx = 0; dz = 1; } else { dx /= l; dz /= l; }
      const x = pw.x + dx * 3, z = pw.z + dz * 3;
      // a site engineer in a blue shirt and a yellow helmet (the player wears the orange / white look)
      const m = new PersonModel({ ...ENGINEER_LOOK, shirt: 0x1e5fa8, headwearColor: 0xffd21f });
      // stands at the player's feet level (on a platform, a bridge deck or a pad), never below the ground
      const feet = pw.y - (Config.player?.height ?? 1.8) / 2;
      m.root.position.set(x, Math.max(host.world.terrain.heightAt(x, z), feet), z);
      m.root.rotation.y = Math.atan2(pw.x - x, pw.z - z);
      host.world.root.add(m.root);
      npc = m;
    } catch (err) {
      console.warn('[english] engineer model', err);
      npc = null;
    }
  };

  // ---- watcher: twice a second -------------------------------------------------------------------------------------------------------
  let active: EnglishSite | null = null; // site whose talk is running
  const inside = new Set<string>(); // sites the player is in now (a talk starts only on ENTERING)
  const lastTalk = new Map<string, number>();
  let pending: EnglishSite | null = null; // entered in a vehicle: the talk starts once he is on foot
  let nearPlace = '';
  let lastT = performance.now();
  let lastY = NaN;
  let steadyN = 0;
  let first = true; // the sites the player starts in do not start a talk at once

  const startSite = (s: EnglishSite): void => {
    if (menu.open) menu.hide();
    const n = addVisit(s.id);
    const d: Dialogue = forSite(siteDialogueFor(s, n), s.name);
    active = s;
    lastTalk.set(s.id, performance.now());
    spawnNpc(s);
    box.play(d, () => {
      active = null;
      window.setTimeout(() => { if (!active) removeNpc(); }, 4000);
    });
  };

  window.setInterval(() => {
    let p: THREE.Vector3;
    try { p = host.player.getWorldPosition(pw); } catch { return; }
    // on foot and not falling (after a teleport the player drops down first): the height has stayed the same for half a second
    steadyN = Math.abs(p.y - lastY) < 0.08 ? steadyN + 1 : 0;
    lastY = p.y;
    const onFoot = !host.player.inVehicle && steadyN >= 2;
    // the engineer keeps standing on the same floor as the player (platform, deck, pad)
    if (npc && steadyN >= 2 && Math.hypot(npc.root.position.x - p.x, npc.root.position.z - p.z) < 8) {
      const feet = p.y - (Config.player?.height ?? 1.8) / 2;
      npc.root.position.y = Math.max(host.world.terrain.heightAt(npc.root.position.x, npc.root.position.z), feet);
    }
    const now = performance.now();
    // leaving the site stops its talk
    if (active && zoneDist(active, p.x, p.z) > 80) { box.close(); active = null; removeNpc(); }
    let place: EnglishSite | null = null;
    for (const s of sites) {
      const d = zoneDist(s, p.x, p.z);
      if (s.kind === 'place') {
        if (d <= 0) place = s;
        continue;
      }
      if (d <= 0) {
        if (!inside.has(s.id)) {
          inside.add(s.id);
          if (!first && now - (lastTalk.get(s.id) ?? -1e9) > 120_000) pending = s;
        }
      } else if (d > 40) {
        inside.delete(s.id);
        if (pending === s) pending = null;
      }
    }
    first = false;
    if (pending && onFoot && !active && !box.open) {
      const s = pending;
      pending = null;
      startSite(s);
    }
    // everyday place chip
    const key = place ? place.id : '';
    if (key !== nearPlace) {
      nearPlace = key;
      menu.setNear(place?.tags ? [...place.tags] : []);
      chip.style.display = place ? 'block' : 'none';
      if (place) chip.textContent = `📍 ${place.name}: practise English here! (এখানে ইংরেজি বলা শিখো)`;
    }
  }, 500);

  // idle animation of the engineer, facing the player
  const tick = (): void => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastT) / 1000);
    lastT = now;
    if (npc) {
      try {
        host.player.getWorldPosition(pw);
        npc.setHeading(Math.atan2(pw.x - npc.root.position.x, pw.z - npc.root.position.z), dt);
        npc.update(dt, 0, 'idle');
      } catch { /* ignore */ }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
