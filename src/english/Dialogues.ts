import { EVERYDAY_1 } from './data/everyday1';
import { EVERYDAY_2 } from './data/everyday2';
import { EVERYDAY_3 } from './data/everyday3';
import { MEETINGS } from './data/meetings';
import { SITE_VISITS } from './data/siteVisits';

/** One spoken line. `you` = the player says it (the child repeats it aloud). */
export interface DLine {
  who: string;
  text: string;
  you: boolean;
}

export type DKind = 'everyday' | 'meeting' | 'site';

export interface Dialogue {
  id: string;
  kind: DKind;
  /** "Hospital: At the reception" */
  title: string;
  /** Bangla title shown under the English one */
  bn: string;
  /** Menu group: the part of the title before ':' ("Hospital") */
  group: string;
  tags: string[];
  lines: DLine[];
}

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Parses the plain text packs in ./data ("## title | bangla | tags" + "Speaker: text" lines). */
export function parsePack(src: string, kind: DKind): Dialogue[] {
  const out: Dialogue[] = [];
  let cur: Dialogue | null = null;
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('## ')) {
      const [title = '', bn = '', tags = ''] = line.slice(3).split('|').map((s) => s.trim());
      const group = title.includes(':') ? title.split(':')[0].trim() : title;
      cur = { id: `${kind}-${slug(title)}`, kind, title, bn, group, tags: tags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean), lines: [] };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const i = line.indexOf(':');
    if (i < 1) continue;
    const who = line.slice(0, i).trim();
    cur.lines.push({ who, text: line.slice(i + 1).trim(), you: who === 'You' });
  }
  return out;
}

let cache: { everyday: Dialogue[]; meetings: Dialogue[]; sites: Dialogue[] } | null = null;

/** All dialogues, parsed once. */
export function allDialogues(): { everyday: Dialogue[]; meetings: Dialogue[]; sites: Dialogue[] } {
  if (!cache) {
    cache = {
      everyday: [...parsePack(EVERYDAY_1, 'everyday'), ...parsePack(EVERYDAY_2, 'everyday'), ...parsePack(EVERYDAY_3, 'everyday')],
      meetings: parsePack(MEETINGS, 'meeting'),
      sites: parsePack(SITE_VISITS, 'site'),
    };
  }
  return cache;
}

export function dialogueById(id: string): Dialogue | null {
  const a = allDialogues();
  return [...a.everyday, ...a.meetings, ...a.sites].find((d) => d.id === id) ?? null;
}

/** A copy of a site-visit dialogue with {site} replaced by the real site name. */
export function forSite(d: Dialogue, siteName: string): Dialogue {
  return { ...d, lines: d.lines.map((l) => ({ ...l, text: l.text.split('{site}').join(siteName) })) };
}

/**
 * The site-visit dialogues that fit a site, best first: the ones whose tags match words of the site (id, name, extra tags), then the general ones.
 * `visit` (how many times the player has been here before) rotates the list so every visit gives a new talk.
 */
export function siteDialogueFor(site: { id: string; name: string; tags?: readonly string[] }, visit: number): Dialogue {
  const sites = allDialogues().sites;
  const words = new Set(
    `${site.id} ${site.name} ${(site.tags ?? []).join(' ')}`.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1),
  );
  const hay = [...words].join(' ');
  // score: a tag that is a whole word of the site counts 3, a long tag found inside a word counts 1; the best match first
  const score = (d: Dialogue): number =>
    d.tags.reduce((s, t) => s + (words.has(t) || t.split('-').every((p) => words.has(p)) ? 3 : t.length > 4 && hay.includes(t) ? 1 : 0), 0);
  const special = sites
    .filter((d) => !d.tags.includes('general'))
    .map((d) => ({ d, s: score(d) }))
    .filter((e) => e.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((e) => e.d);
  const general = sites.filter((d) => d.tags.includes('general'));
  // first visit: the special talk for this kind of site; later visits: safety, progress, quality ... then the special ones again
  const order = [...special, ...general];
  return order[visit % order.length];
}
