import * as THREE from 'three';
import { Q } from './Quality';

/**
 * PHONE / PC PERF (2026-12-08): far cars, buses, trucks, helicopters ... in FEW draw calls.
 * A vehicle model is built from ~100-300 separate meshes (each one a draw call, about half of them also in the shadow pass): 20-30 cars around
 * the player were 4000-6000 draw calls, the biggest cost on a phone. When a model is farther than Q.detailCullDist from the camera:
 *   - its parts are merged (once, in the background, at most one model per frame) into one mesh per material ("proxy", a child of the model,
 *     so it moves, turns and is lit like the model); the original parts go to a layer the cameras do not draw (their `visible` flag is not
 *     touched, so the game's own show / hide of parts keeps working);
 *   - lamps / glows / glass (basic, transparent or additive materials), skinned meshes (drivers) and instanced meshes are never merged or hidden;
 *   - until its proxy is ready, only the small parts (< 30 cm: mirrors, wipers, bolts) are hidden.
 * Near again: the proxy is hidden and the real parts come back at once. The proxy is rebuilt when the model's visible parts changed.
 * The models are found by themselves (top-level groups of the scene with many meshes), nothing has to register.
 */
const FAR_LAYER = 30;
const SMALL_R = 0.3; // m
const MIN_MESHES = 30; // a group with fewer meshes is not a detailed model

interface ModelState {
  parts: THREE.Mesh[]; // mergeable parts (effective visibility at scan time)
  small: THREE.Mesh[];
  far: boolean;
  proxy: THREE.Group | null;
  proxyKey: number; // number of visible mergeable parts when the proxy was built
  hiddenNow: THREE.Mesh[];
}

const tmp = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const inv = new THREE.Matrix4();
const rel = new THREE.Matrix4();
const nm = new THREE.Matrix3();

function isLamp(m: THREE.Mesh): boolean {
  const mats = Array.isArray(m.material) ? m.material : [m.material];
  for (const mat of mats) {
    if (!mat || (mat as THREE.MeshBasicMaterial).isMeshBasicMaterial || mat.transparent || mat.blending !== THREE.NormalBlending || (mat as THREE.ShaderMaterial).isShaderMaterial) return true;
  }
  return false;
}

/** visible all the way up to the model root */
function shown(o: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let q: THREE.Object3D | null = o; q && q !== root; q = q.parent) if (!q.visible) return false;
  return true;
}

export class DetailCull {
  private readonly models = new Map<THREE.Object3D, ModelState>();
  private scanIn = 1;
  private tickIn = 0;
  /** for the perf report: parts not drawn now / proxies in use */
  hidden = 0;
  proxies = 0;

  constructor(private readonly scene: THREE.Scene) {}

  update(dt: number, cam: THREE.Vector3): void {
    if (Q.detailCullDist <= 0) return;
    this.scanIn -= dt;
    if (this.scanIn <= 0) {
      this.scanIn = 2;
      this.scan();
    }
    this.tickIn -= dt;
    if (this.tickIn > 0) return;
    this.tickIn = 0.2;
    const d0 = Q.detailCullDist;
    let built = 0, hidden = 0, proxies = 0;
    for (const [root, st] of this.models) {
      const d = root.getWorldPosition(tmp).distanceTo(cam);
      const far = st.far ? d > d0 * 0.9 : d > d0; // 10 % hysteresis: no flicker at the border
      if (far && !st.proxy && built < 1) {
        this.buildProxy(root, st);
        built++;
      }
      if (far !== st.far || (far && st.proxy && !st.proxy.visible)) {
        this.restore(st);
        st.far = far;
        if (far) {
          const list = st.proxy ? st.parts : st.small;
          for (const m of list) m.layers.set(FAR_LAYER);
          st.hiddenNow = list;
          if (st.proxy) st.proxy.visible = true;
        }
      }
      if (st.far) {
        hidden += st.hiddenNow.length;
        if (st.proxy?.visible) proxies++;
      }
    }
    this.hidden = hidden;
    this.proxies = proxies;
  }

  private restore(st: ModelState): void {
    for (const m of st.hiddenNow) m.layers.set(0);
    st.hiddenNow = [];
    if (st.proxy) st.proxy.visible = false;
  }

  private dropProxy(st: ModelState): void {
    if (!st.proxy) return;
    st.proxy.parent?.remove(st.proxy);
    for (const c of st.proxy.children) (c as THREE.Mesh).geometry.dispose();
    st.proxy = null;
  }

  /** One merged mesh per material from the visible parts, in the model's own space. */
  private buildProxy(root: THREE.Object3D, st: ModelState): void {
    root.updateWorldMatrix(true, true);
    inv.copy(root.matrixWorld).invert();
    const byMat = new Map<THREE.Material, { pos: number[]; nor: number[]; uv: number[] | null; col: number[] | null }>();
    let used = 0;
    for (const m of st.parts) {
      if (!shown(m, root)) continue;
      const mat = m.material as THREE.Material;
      const g = m.geometry;
      const P = g.getAttribute('position') as THREE.BufferAttribute | undefined;
      const N = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
      if (!P || !N) continue;
      const needUv = !!(mat as THREE.MeshStandardMaterial).map;
      const needCol = !!(mat as THREE.MeshStandardMaterial).vertexColors;
      const UV = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
      const C = g.getAttribute('color') as THREE.BufferAttribute | undefined;
      if ((needUv && !UV) || (needCol && !C)) continue;
      let b = byMat.get(mat);
      if (!b) byMat.set(mat, (b = { pos: [], nor: [], uv: needUv ? [] : null, col: needCol ? [] : null }));
      rel.multiplyMatrices(inv, m.matrixWorld);
      nm.getNormalMatrix(rel);
      const flip = rel.determinant() < 0;
      const idx = g.index;
      const start = g.drawRange.start, cnt = Math.min(g.drawRange.count, idx ? idx.count : P.count);
      for (let t = 0; t + 2 < cnt; t += 3) {
        for (let c = 0; c < 3; c++) {
          const cc = flip && c > 0 ? 3 - c : c; // mirrored part: reverse the winding
          const k = start + t + cc;
          const v = idx ? idx.getX(k) : k;
          tmp.fromBufferAttribute(P, v).applyMatrix4(rel);
          b.pos.push(tmp.x, tmp.y, tmp.z);
          tmp.fromBufferAttribute(N, v).applyMatrix3(nm).normalize();
          b.nor.push(tmp.x, tmp.y, tmp.z);
          if (b.uv && UV) b.uv.push(UV.getX(v), UV.getY(v));
          if (b.col && C) b.col.push(C.getX(v), C.getY(v), C.getZ(v));
        }
      }
      used++;
    }
    this.dropProxy(st);
    const grp = new THREE.Group();
    grp.name = 'far-proxy';
    for (const [mat, b] of byMat) {
      if (!b.pos.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      if (b.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      if (b.col) g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      g.computeBoundingSphere();
      const pm = new THREE.Mesh(g, mat);
      pm.castShadow = true;
      pm.receiveShadow = true;
      grp.add(pm);
    }
    grp.visible = false;
    root.add(grp);
    st.proxy = grp;
    st.proxyKey = used;
  }

  private scan(): void {
    const seen = new Set<THREE.Object3D>();
    for (const c of this.scene.children) {
      if (c.name === 'WorldRoot' || (c as THREE.Camera).isCamera || (c as THREE.Light).isLight) continue;
      let n = 0;
      const small: THREE.Mesh[] = [];
      const parts: THREE.Mesh[] = [];
      let shownParts = 0;
      c.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || o.name === 'far-proxy' || o.parent?.name === 'far-proxy') return;
        n++;
        if ((m as THREE.InstancedMesh).isInstancedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(m.material) || !m.geometry || isLamp(m)) return;
        parts.push(m);
        if (shown(m, c)) shownParts++;
        const g = m.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        m.getWorldScale(tmpS);
        if ((g.boundingSphere?.radius ?? 1) * Math.max(tmpS.x, tmpS.y, tmpS.z) < SMALL_R) small.push(m);
      });
      if (n < MIN_MESHES || parts.length < 20) continue;
      seen.add(c);
      let st = this.models.get(c);
      if (!st) {
        this.models.set(c, (st = { parts, small, far: false, proxy: null, proxyKey: -1, hiddenNow: [] }));
        continue;
      }
      // parts added / removed / shown / hidden since the proxy was built: back to the real parts, a new proxy is built
      if (st.parts.length !== parts.length || (st.proxy && st.proxyKey !== shownParts)) {
        this.restore(st);
        this.dropProxy(st);
        st.far = false;
      }
      st.parts = parts;
      st.small = small;
    }
    // models that left the scene: their parts back to the normal layer (a pooled car may come back later)
    for (const [root, st] of this.models) {
      if (seen.has(root)) continue;
      this.restore(st);
      this.dropProxy(st);
      this.models.delete(root);
    }
  }
}
