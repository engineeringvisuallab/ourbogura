import * as THREE from 'three';

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export interface HullParams {
  L: number;
  B: number;
  draft: number;
  freeboard: number;
  /** Stations along the length. */
  stations?: number;
  /** Fullness of the bow (0.62 = fine cruise bow, 0.8 = blunt tanker bow): where the parallel body ends (0..1 of L). */
  bowStart?: number;
  /** Rise of the deck at the bow, as a share of L (default 0.018: a passenger ship; a container ship has hardly any). */
  sheerK?: number;
}

export interface HullResult {
  /** Underwater part (keel to waterline) and the part above water (waterline to deck edge). */
  lower: THREE.BufferGeometry;
  upper: THREE.BufferGeometry;
  /** Open main deck (flat strip at the sheer line). */
  deck: THREE.BufferGeometry;
  /** Half breadth and deck height at a position z (for placing things on the deck). */
  halfBeamAt(z: number): number;
  deckY(z: number): number;
}

/**
 * Lofted ship hull: sections (stations) along the length, each a 13-point ring (keel centre, bilge, side, flared top), joined into a skin.
 * Local frame: bow +Z, port +X, y = 0 at the waterline, origin at midship.
 * Rounded stern with a slightly raised counter, pointed raked bow, upward sheer at the bow, flare above the waterline.
 */
export function buildHull(p: HullParams): HullResult {
  const NS = p.stations ?? 56;
  const bowStart = p.bowStart ?? 0.64;
  const { L, B, draft: D, freeboard: F } = p;

  const halfFrac = (t: number): number => {
    if (t < 0.1) return 0.62 + 0.38 * smooth(t / 0.1); // stern: rounded counter
    if (t <= bowStart) return 1;
    const u = (t - bowStart) / (1 - bowStart);
    return Math.max(0.02, 1 - Math.pow(u, 2.1));
  };
  const sheer = (t: number): number => (p.sheerK ?? 0.018) * L * Math.pow(t, 3.2); // bow rises
  const deckAt = (t: number): number => F + sheer(t);
  const keelAt = (t: number): number => {
    let k = -D;
    k *= 1 - 0.3 * smooth(1 - t / 0.12); // stern rises
    k *= 1 - 0.85 * smooth((t - 0.8) / 0.2); // bow cut-away
    return k;
  };

  const tOf = (z: number): number => (z + L / 2) / L;

  // ring per station: 13 points, ring[2] and ring[10] are on the waterline
  const rings: THREE.Vector3[][] = [];
  for (let i = 0; i <= NS; i++) {
    const t = i / NS;
    const z = -L / 2 + t * L;
    const hb = (B / 2) * halfFrac(t);
    const yb = keelAt(t);
    const yd = deckAt(t);
    const flare = 1 + 0.07 * smooth((t - 0.5) / 0.5);
    // right side from keel to deck edge: [xFraction, y]
    const half: [number, number][] = [
      [0.0, yb],
      [0.55, yb],
      [0.88, yb * 0.7],
      [0.985, yb * 0.25],
      [1.0, 0],
      [1.0 * (1 + (flare - 1) * 0.5), yd * 0.5],
      [flare, yd],
    ];
    const ring: THREE.Vector3[] = [];
    for (let k = 6; k >= 1; k--) ring.push(new THREE.Vector3(hb * half[k][0], half[k][1], z)); // port side, deck -> bilge (x > 0)
    ring.push(new THREE.Vector3(0, half[0][1], z)); // keel centre
    for (let k = 1; k <= 6; k++) ring.push(new THREE.Vector3(-hb * half[k][0], half[k][1], z)); // starboard
    rings.push(ring);
  }
  const RN = rings[0].length; // 13

  const skin = (segFrom: number, segTo: number): THREE.BufferGeometry => {
    const pos: number[] = [];
    for (let i = 0; i < NS; i++) {
      for (let s = segFrom; s < segTo; s++) {
        const a = rings[i][s], b = rings[i][s + 1], c = rings[i + 1][s], d = rings[i + 1][s + 1];
        // winding: outward normals (port side faces +x)
        pos.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
        pos.push(b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  };

  // transom (stern plate): a fan over the first ring
  const transom = (): number[] => {
    const r = rings[0];
    const out: number[] = [];
    const c = new THREE.Vector3(0, (r[0].y + r[RN - 1].y) / 2, r[0].z);
    for (let s = 0; s < RN - 1; s++) out.push(c.x, c.y, c.z, r[s].x, r[s].y, r[s].z, r[s + 1].x, r[s + 1].y, r[s + 1].z);
    return out;
  };

  // lower = segments 2..9 (between the two waterline points), upper = 0,1 and 10,11
  const lower = skin(2, 10);
  const upperSides = [skin(0, 2), skin(10, 12)];
  const tp = transom();
  const upperPos: number[] = [];
  for (const g of upperSides) upperPos.push(...Array.from(g.getAttribute('position').array));
  upperPos.push(...tp);
  const upper = new THREE.BufferGeometry();
  upper.setAttribute('position', new THREE.Float32BufferAttribute(upperPos, 3));
  upper.computeVertexNormals();

  // deck: strip between the two top points of every ring, facing up
  const dp: number[] = [];
  for (let i = 0; i < NS; i++) {
    const a = rings[i][0], b = rings[i][RN - 1], c = rings[i + 1][0], d = rings[i + 1][RN - 1];
    dp.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    dp.push(b.x, b.y, b.z, d.x, d.y, d.z, c.x, c.y, c.z);
  }
  const deck = new THREE.BufferGeometry();
  deck.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3));
  deck.computeVertexNormals();

  return {
    lower, upper, deck,
    halfBeamAt: (z) => (B / 2) * halfFrac(tOf(z)),
    deckY: (z) => deckAt(tOf(z)),
  };
}
