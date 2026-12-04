// OUR BOGURA: key 3 = the ROAD NUMBERS of the real roads (Roktim 2026-12-04: "road er number ... setting theke road name show kora jai ...
// jeno kono road correction korte chaile kora jai"). Every numbered road near the camera gets a coloured centre line and (Settings > road names)
// a pole with its number + name, so a wrong road can be named in a correction (tools/bogura_road_edits.json). Rebuilt as the camera moves.
// Not a road: no physics, no traffic. fog: false, like RoadCentreLayer. Parent = world.root (absolute world coordinates).
import * as THREE from 'three';
import type { BoguraRoadNet, BoguraPiece } from './BoguraRoadNet';

const RADIUS = 2500;
const REBUILD = 700;
const LIFT = 1.5;
const COLOUR: Record<BoguraPiece['cls'], number> = { hwy: 0xff2a2a, sl: 0xff9a00, zila: 0xffd400, town: 0x2ad4ff, village: 0x7dff6a };

function label(text: string, hex: number): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.font = 'bold 36px sans-serif';
  const w = Math.min(512, Math.ceil(g.measureText(text).width) + 28);
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.fillRect(0, 0, w, 64);
  g.strokeStyle = '#' + hex.toString(16).padStart(6, '0');
  g.lineWidth = 6;
  g.strokeRect(3, 3, w - 6, 58);
  g.fillStyle = '#111';
  g.font = 'bold 36px sans-serif';
  g.textBaseline = 'middle';
  g.fillText(text, 14, 34);
  const t = new THREE.CanvasTexture(c);
  t.repeat.set(w / 512, 1);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, fog: false }));
  s.scale.set((w / 64) * 9, 9, 1);
  s.renderOrder = 10;
  return s;
}

export class BoguraRoadLabels {
  readonly group = new THREE.Group();
  private readonly names = new THREE.Group();
  private readonly lines = new THREE.Group();
  private at: { x: number; z: number } | null = null;
  private namesOn = true;

  constructor(private readonly parent: THREE.Object3D, private readonly net: BoguraRoadNet, private readonly heightAt: (x: number, z: number) => number) {
    this.group.name = 'BoguraRoadLabels';
    this.group.visible = false;
    this.group.add(this.lines, this.names);
    parent.add(this.group);
  }

  get visible(): boolean {
    return this.group.visible;
  }

  setNames(on: boolean): void {
    this.namesOn = on;
    this.names.visible = on;
  }

  toggle(): void {
    this.group.visible = !this.group.visible;
    if (!this.group.visible) this.clear();
    this.at = null;
  }

  /** Camera position (absolute world x, z). */
  update(x: number, z: number): void {
    if (!this.group.visible) return;
    if (this.at && Math.hypot(x - this.at.x, z - this.at.z) < REBUILD) return;
    this.at = { x, z };
    this.clear();
    // centre lines of every piece near the camera, one mesh per class
    const pos: Record<string, number[]> = { hwy: [], sl: [], zila: [], town: [], village: [] };
    const best = new Map<string, { r: BoguraPiece; i: number; len: number }>();
    for (const r of this.net.roads) {
      const n = r.xs.length;
      let near = false;
      for (let i = 0; i < n; i += 4) if (Math.abs(r.xs[i] - x) < RADIUS && Math.abs(r.zs[i] - z) < RADIUS) { near = true; break; }
      if (!near) continue;
      const P = pos[r.cls];
      const w = r.cls === 'town' || r.cls === 'village' ? 1.2 : 2.2;
      for (let i = 0; i + 1 < n; i++) {
        const ax = r.xs[i], az = r.zs[i], bx = r.xs[i + 1], bz = r.zs[i + 1];
        const l = Math.hypot(bx - ax, bz - az) || 1, nx = (-(bz - az) / l) * w * 0.5, nz = ((bx - ax) / l) * w * 0.5;
        const ya = this.heightAt(ax, az) + LIFT, yb = this.heightAt(bx, bz) + LIFT;
        P.push(ax + nx, ya, az + nz, ax - nx, ya, az - nz, bx + nx, yb, bz + nz, bx - nx, yb, bz - nz, bx + nx, yb, bz + nz, ax - nx, ya, az - nz);
      }
      // the label goes on the longest piece of a number, at its middle
      const b = best.get(r.no);
      if (!b || r.length > b.len) {
        let i = 0;
        while (i + 1 < n && r.cum[i + 1] < r.length / 2) i++;
        best.set(r.no, { r, i, len: r.length });
      }
    }
    for (const cls of Object.keys(pos) as BoguraPiece['cls'][]) {
      if (!pos[cls].length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos[cls], 3));
      const m = new THREE.MeshBasicMaterial({ color: COLOUR[cls], side: THREE.DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      this.lines.add(mesh);
    }
    let k = 0;
    for (const { r, i } of best.values()) {
      const px = r.xs[i], pz = r.zs[i], y = this.heightAt(px, pz) + LIFT;
      const h = (r.cls === 'town' || r.cls === 'village' ? 14 : 24) + (k++ % 3) * 5;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([px, y, pz, px, y + h, pz], 3));
      this.names.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLOUR[r.cls], fog: false })));
      const name = (this.net.names.get(r.no) ?? '').replace(/\s+/g, ' ');
      const s = label(name ? `${r.no} · ${name}` : r.no, COLOUR[r.cls]);
      s.position.set(px, y + h + 5, pz);
      this.names.add(s);
    }
    this.names.visible = this.namesOn;
  }

  private clear(): void {
    for (const grp of [this.lines, this.names]) {
      for (const o of [...grp.children]) {
        grp.remove(o);
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material & { map?: THREE.Texture | null };
        mat?.map?.dispose();
        mat?.dispose();
      }
    }
  }

  dispose(): void {
    this.clear();
    this.parent.remove(this.group);
  }
}
