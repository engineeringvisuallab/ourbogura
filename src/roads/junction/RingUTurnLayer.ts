// RING U-TURN, STEP 5 (2026-11-29): the lane-drop U-turn units of the 8-lane ring M8 as ONE flat decal mesh in the game (vertex colours, shared material), absolute world coordinates, parent = world.root.
// Mesh = RingUTurnMesh.ts (pure maths, checked headless by scripts/ring-uturn-mesh-check.ts). Switch: Config.roads.ringUTurn.enabled (default OFF) OR the URL flag ?ringuturn=1 (look without editing Config).
// STEP S9: the same layer also stands the 18 advance sign boards (RingUTurnSigns.ts): 3 kinds x 2 approaches x 3 sites, drawn as 4 instanced meshes (3 board kinds + posts), no shadows, built once.
// The ring itself is not changed. If the build fails the layer is skipped and the game continues (same rule as J300Layer). NOT in this layer: collision (decals and sign posts have none), AI U-turns, arrows, lamps.
import * as THREE from 'three';
import type { RoadNetwork } from '../RoadNetwork';
import { buildRingUTurnMesh, RU_LIFT, type RingLike } from './RingUTurnMesh';
import { RING_SIGN, ringSignText, ringUTurnSignSpots, type RingSignKind } from './RingUTurnSigns';

export class RingUTurnLayer {
  private readonly group = new THREE.Group();
  private readonly mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  private geo: THREE.BufferGeometry | null = null;
  private readonly signDisposables: Array<{ dispose(): void }> = [];

  static urlFlag(): boolean { try { return typeof location !== 'undefined' && new URLSearchParams(location.search).get('ringuturn') === '1'; } catch { return false; } }

  /** Look test without editing code: open the game with ?ringuturn=1&ringlift=0.12 (metres over the height field, 0.01 .. 0.3; default RU_LIFT). */
  static urlLift(): number { try { const v = typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('ringlift')) : NaN; return Number.isFinite(v) && v >= 0.01 && v <= 0.3 ? v : RU_LIFT; } catch { return RU_LIFT; } }

  constructor(private readonly parent: THREE.Object3D, enabled: boolean, roads: RoadNetwork, stations: readonly number[], heightAt: (x: number, z: number) => number) {
    this.group.name = 'ring-uturn';
    if (!enabled && !RingUTurnLayer.urlFlag()) return;
    try { this.build(roads, stations, heightAt); } catch (e) { console.error('[RingUTurnLayer] build failed, layer skipped, game continues', e); }
  }

  private build(roads: RoadNetwork, stations: readonly number[], heightAt: (x: number, z: number) => number): void {
    const ring = roads.roads.find((r) => r.name === 'M8');
    if (!ring) { console.warn('[RingUTurnLayer] ring M8 not found, layer skipped'); return; }
    const d = buildRingUTurnMesh(ring, stations, heightAt, RingUTurnLayer.urlLift());
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(d.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(d.colors, 3));
    g.setIndex(d.indices);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.mat);
    mesh.name = 'ring-uturn-decals';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // the bounding sphere of 3 far apart units is huge anyway
    this.geo = g;
    this.group.add(mesh);
    try { this.buildSigns(ring, stations, heightAt); } catch (e) { console.error('[RingUTurnLayer] signs failed, decals kept', e); }
    this.parent.add(this.group);
    console.info(`[RingUTurnLayer] ${d.stats.units} units, ${d.stats.tris} triangles at ring stations ${stations.join(', ')}`);
  }

  /** Canvas picture of one board kind (Bangla + English, a U-turn arrow on the left). Painted once. */
  private paintSign(kind: RingSignKind): THREE.CanvasTexture {
    const [bw, bh] = RING_SIGN.size[kind];
    const W = Math.round(bw * 160), H = Math.round(bh * 160);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d')!;
    g.fillStyle = kind === 'lane' ? '#0b4f9c' : '#0b6b3b';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.strokeRect(10, 10, W - 20, H - 20);
    // U-turn arrow: up on the left leg, over the top, down on the right leg, arrow head pointing down
    const ax = W * 0.17, ay = H * 0.5, r = W * 0.075, top = H * 0.2, bot = H * 0.8;
    g.lineWidth = Math.max(10, W * 0.028); g.lineCap = 'butt'; g.lineJoin = 'miter';
    g.beginPath(); g.moveTo(ax - r, bot); g.lineTo(ax - r, top + r); g.arc(ax, top + r, r, Math.PI, 0, false); g.lineTo(ax + r, ay + H * 0.08); g.stroke();
    g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(ax + r - r * 0.9, ay + H * 0.08); g.lineTo(ax + r + r * 0.9, ay + H * 0.08); g.lineTo(ax + r, ay + H * 0.08 + r * 1.3); g.closePath(); g.fill();
    const t = ringSignText(kind);
    const BN = '"Noto Sans Bengali", "Nirmala UI", "Vrinda", "Shonar Bangla", "Kalpurush", sans-serif', LAT = '"Segoe UI", Arial, Helvetica, sans-serif';
    const tx = W * 0.62, maxW = W * 0.6;
    const row = (text: string, y: number, size: number, family: string): void => {
      let sz = size; g.font = `700 ${sz}px ${family}`;
      while (g.measureText(text).width > maxW && sz > 14) { sz -= 2; g.font = `700 ${sz}px ${family}`; }
      g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, tx, y);
    };
    row(t.bn1, H * 0.2, H * 0.17, BN);
    row(t.en1, H * 0.38, H * 0.15, LAT);
    row(t.bn2, H * 0.62, H * 0.17, BN);
    row(t.en2, H * 0.8, H * 0.15, LAT);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  /** The 18 side boards: 3 InstancedMesh (one per board kind) + 1 for all posts = 4 draw calls. */
  private buildSigns(ring: RingLike, stations: readonly number[], heightAt: (x: number, z: number) => number): void {
    const spots = ringUTurnSignSpots(ring, stations, heightAt);
    const metal = new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.6, metalness: 0.4 });
    const dummy = new THREE.Object3D();
    const postGeo = new THREE.CylinderGeometry(0.07, 0.07, RING_SIGN.postLen, 8);
    const posts = new THREE.InstancedMesh(postGeo, metal, spots.length * 2);
    posts.name = 'ring-uturn-sign-posts'; posts.castShadow = false; posts.frustumCulled = false;
    this.signDisposables.push(postGeo, metal);
    let pi = 0;
    for (const kind of ['km1', 'm500', 'lane'] as RingSignKind[]) {
      const mine = spots.filter((p) => p.kind === kind);
      if (!mine.length) continue;
      const [bw, bh] = RING_SIGN.size[kind];
      const tex = this.paintSign(kind);
      const front = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.0, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.18 });
      const geo = new THREE.BoxGeometry(bw, bh, 0.08);
      const boards = new THREE.InstancedMesh(geo, [metal, metal, metal, metal, front, metal], mine.length); // BoxGeometry faces: +x -x +y -y +z -z; the picture is on +z
      boards.name = `ring-uturn-sign-${kind}`; boards.castShadow = false; boards.frustumCulled = false;
      this.signDisposables.push(tex, front, geo);
      mine.forEach((p, i) => {
        dummy.rotation.set(0, p.yaw, 0);
        dummy.position.set(p.x + p.fx * 0.12, p.y + RING_SIGN.centreY, p.z + p.fz * 0.12);
        dummy.updateMatrix(); boards.setMatrixAt(i, dummy.matrix);
        const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw); // local +x in world
        for (const k of [-1, 1]) {
          dummy.position.set(p.x + rx * k * (bw / 2 - 0.25), p.y + RING_SIGN.postLen / 2 - RING_SIGN.postBelow, p.z + rz * k * (bw / 2 - 0.25));
          dummy.updateMatrix(); posts.setMatrixAt(pi++, dummy.matrix);
        }
      });
      boards.instanceMatrix.needsUpdate = true;
      this.group.add(boards);
      this.signDisposables.push(boards);
    }
    posts.count = pi; posts.instanceMatrix.needsUpdate = true;
    this.group.add(posts);
    this.signDisposables.push(posts);
    console.info(`[RingUTurnLayer] ${spots.length} sign boards (4 draw calls)`);
  }

  dispose(): void {
    this.parent.remove(this.group);
    this.geo?.dispose();
    this.mat.dispose();
    for (const d of this.signDisposables) d.dispose();
  }
}
