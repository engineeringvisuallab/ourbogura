import { Config } from '../core/Config';
import { EVC_PLACES } from '../bogura/EvcPlaces';
import { RAIL_STATIONS } from '../bogura/BoguraRailData';
import { BOGURA_OVERPASSES } from '../bogura/roads/BoguraOverpassData';

/**
 * OUR BOGURA: where the spoken-English talks happen (real Bogura spots, world metres: x east, z = -Y south).
 *  kind 'site'  = engineering site: the talk starts by itself ("Assalamualaikum! Welcome to <name>.")
 *  kind 'place' = everyday place (hospital, mall, library, police): a chip suggests the matching dialogues.
 * New structures (bridges, flyovers, interchanges, new stations ...) can be added at run time with
 * registerEnglishSite({...}) from './english', or window.__spokenEnglish.registerSite({...}).
 */
export interface EnglishSite {
  id: string;
  name: string;
  kind: 'site' | 'place';
  x: number;
  z: number;
  /** zone: an axis-aligned rectangle (world m) ... */
  rect?: { x0: number; x1: number; z0: number; z1: number };
  /** ... or a circle of this radius round (x, z) (default 120 m) */
  r?: number;
  /** words that pick the dialogues (site: "rail", "bridge", "river" ...; place: "hospital", "mall" ...) */
  tags?: readonly string[];
}

const ev = (k: string): { x: number; z: number } | null => {
  const p = EVC_PLACES[k];
  return p ? { x: p.X, z: -p.Y } : null;
};

export function gameSites(): EnglishSite[] {
  if (!Config.bogura.enabled) return [];
  const out: EnglishSite[] = [];
  const S = (id: string, name: string, x: number, z: number, r: number, tags: string[]): void => void out.push({ id, name, kind: 'site', x, z, r, tags });
  const P = (id: string, name: string, x: number, z: number, r: number, tags: string[]): void => void out.push({ id, name, kind: 'place', x, z, r, tags });

  // --- engineering sites
  S('bg-rail-bogura', 'Bogura Railway Station', -630, -45, 150, ['rail', 'station', 'train']);
  const seen = new Set<string>(['Bogura Railway Station']);
  for (const st of RAIL_STATIONS) {
    // only the stations with a proper English name (the others are transliterated Bangla)
    if (!st.name || seen.has(st.name) || !/^[A-Z]/.test(st.name)) continue;
    seen.add(st.name);
    const ghat = /ghat/i.test(st.name);
    const nm = st.name.split(',')[0].trim();
    S(`bg-rail-${nm.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, nm, st.x, st.z, ghat ? 250 : 130, ghat ? ['river', 'ghat', 'port'] : ['rail', 'station', 'junction']);
  }
  const air = ev('airport');
  if (air) S('bg-airport', 'Bogura Airport', air.x, air.z, 900, ['airport', 'runway']);
  const mil = ev('airportMil');
  if (mil) S('bg-airbase', 'the Military Air Base', mil.x, mil.z, 900, ['airport', 'airbase', 'runway']);
  S('bg-jamuna-ghat', 'Jamuna Ghat, Sariakandi', 20457, -5793, 350, ['river', 'ghat', 'jamuna', 'embankment']);
  S('bg-satmatha', 'Satmatha Junction', -30, 10, 45, ['traffic', 'road', 'junction', 'satmatha']);
  S('bg-szmc', 'Shaheed Ziaur Rahman Medical College Hospital', -1876, 2428, 160, ['hospital', 'biomedical']);
  BOGURA_OVERPASSES.forEach((o, i) => {
    if (o[4] < 15) return;
    S(`bg-overpass-${i}`, 'the Highway Overpass', o[0], o[1], o[4] + 60, ['bridge', 'flyover', 'highway']);
  });

  // --- everyday places
  P('pl-szmc', 'Hospital', -1876, 2428, 220, ['hospital', 'pharmacy', 'emergency']);
  P('pl-station', 'Railway station', -630, -45, 200, ['train', 'station', 'transport']);
  const mall = ev('mall');
  if (mall) P('pl-mall', 'City Mall', mall.x, mall.z, 220, ['mall', 'shopping', 'lift', 'food']);
  const lib = ev('library');
  if (lib) P('pl-library', 'Library and Edward Park', lib.x, lib.z, 200, ['library', 'park']);
  const th = ev('thana');
  if (th) P('pl-thana', 'Police Lines', th.x, th.z, 150, ['police', 'office']);
  if (air) P('pl-airport', 'Airport', air.x, air.z, 1000, ['airport']);
  P('pl-satmatha', 'Satmatha', -30, 10, 180, ['shopping', 'directions', 'rickshaw', 'food', 'bank']);
  return out;
}
