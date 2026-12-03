import { UI_FONT } from './theme';
import { adminLines, formatLatLon, worldToLatLon } from '../bogura/BoguraAdmin';
import { roadNear } from '../bogura/OsmRoads';

/**
 * OUR BOGURA where-am-I readout (top right, under the minimap), like the Bangladesh game: X / Y / Z (metres: X east, Y north, Z height;
 * (0, 0) = Satmatha), latitude / longitude, the road under you (within 25 m of an OSM centre line), union, thana, district + division.
 * F4 shows / hides it. Updates 10 times a second.
 */
const ROAD_KIND = ['Main road', 'Secondary road', 'Local road', 'Path'];

export class CoordHud {
  private el = document.createElement('div');
  private visible = true;
  private acc = 1;

  constructor(parent: HTMLElement, private top: () => number) {
    Object.assign(this.el.style, {
      position: 'fixed', right: '14px', margin: '0', padding: '7px 11px', zIndex: '11', pointerEvents: 'none',
      font: `12px/1.5 ${UI_FONT}, ui-monospace, monospace`, color: '#f4fff8', background: 'rgba(8,24,18,.62)', borderRadius: '9px',
      whiteSpace: 'pre', textAlign: 'right', textShadow: '0 1px 2px rgba(0,0,0,.6)',
    } satisfies Partial<CSSStyleDeclaration>);
    parent.appendChild(this.el);
  }

  toggle(): void {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'block' : 'none';
    this.acc = 1;
  }

  /** p = world position (three.js: y up, z south). */
  update(dt: number, p: { x: number; y: number; z: number }): void {
    if (!this.visible) return;
    this.acc += dt;
    if (this.acc < 0.1) return;
    this.acc = 0;
    this.el.style.top = `${this.top()}px`;
    const road = roadNear(p.x, p.z, 25);
    const admin = adminLines(p.x, p.z);
    this.el.textContent = [
      `X ${p.x.toFixed(1)}   Y ${(-p.z).toFixed(1)}   Z ${p.y.toFixed(1)}`,
      formatLatLon(worldToLatLon(p.x, p.z)),
      ...(road ? [`Road: ${road.name ?? ROAD_KIND[road.c] ?? 'Road'}`] : []),
      ...admin,
      admin.length ? 'Bogura District, Rajshahi Division' : 'Outside Bogura District',
    ].join('\n');
  }
}
