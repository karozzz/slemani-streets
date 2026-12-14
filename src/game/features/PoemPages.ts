import {
  BufferAttribute,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  DoubleSide,
} from 'three/webgpu';
import { PAGE_TUNING, POEM_PAGES, type PoemPage } from '../../content/poemPages';
import type { FeatureHost } from './host';
import { PLACE_INTERVAL, placeNear } from './placement';

/** A page in the world. */
interface PageState {
  readonly page: PoemPage;
  /** Found key (`page:<id>`), built once. */
  readonly key: string;
  readonly guess: { x: number; z: number };
  x: number;
  y: number;
  z: number;
  placed: boolean;
}

/** Found key of a page in the feature save. */
export function pageKey(id: string): string {
  return `page:${id}`;
}

/** A sheet of paper, slightly folded (two quads), cream with faint ink lines. */
function paperGeometry(): PlaneGeometry {
  const g = new PlaneGeometry(0.42, 0.56, 2, 6);
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const paper = new Color('#f4ead2');
  const ink = new Color('#6b5a44');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    pos.setZ(i, Math.abs(x) * 0.18);
    const row = Math.round((y + 0.28) / (0.56 / 6));
    const c = row > 0 && row < 6 && Math.abs(x) < 0.19 ? ink : paper;
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Hidden poem pages (FEATURE_GAP #4): placed on the nearest pavement once the street data there is in, drawn only
 * close by (slow float and turn), taken on foot by walking into them. Found pages are never drawn again.
 */
export class PoemPages {
  readonly root = new Group();
  private readonly items: PageState[];
  private readonly mesh: InstancedMesh;
  private readonly material = new MeshStandardMaterial({
    vertexColors: true,
    side: DoubleSide,
    roughness: 0.8,
    emissive: new Color('#3a2a10'),
  });
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly s = new Vector3(1, 1, 1);
  private readonly up = new Vector3(0, 1, 0);
  private time = 0;
  private placeIn = 0;
  private readonly foundAt = (i: number): boolean => {
    const it = this.items[i];
    return it ? this.isFound(it.key) : true;
  };

  constructor(
    private readonly host: FeatureHost,
    private readonly isFound: (key: string) => boolean,
  ) {
    this.items = POEM_PAGES.map((page) => ({
      page,
      key: pageKey(page.id),
      guess: host.toWorld(page.lat, page.lon),
      x: 0,
      y: 0,
      z: 0,
      placed: false,
    }));
    this.mesh = new InstancedMesh(paperGeometry(), this.material, POEM_PAGES.length);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.root.name = 'poem-pages';
    this.root.add(this.mesh);
    host.root.add(this.root);
  }

  /** Places pages near the player (every `PLACE_INTERVAL`); returns the page taken this step (on foot), or null. */
  step(dt: number, onFoot: boolean, x: number, y: number, z: number): PoemPage | null {
    const t = PAGE_TUNING;
    this.placeIn -= dt;
    if (this.placeIn <= 0) {
      this.placeIn = PLACE_INTERVAL;
      placeNear(this.items, this.host, x, z, t.drawDistance + t.snapRadius, t.snapRadius, this.foundAt);
    }
    let taken: PoemPage | null = null;
    for (const it of this.items) {
      if (!it.placed || this.isFound(it.key)) continue;
      if (!taken && onFoot && Math.abs(it.y - y) < 2.5 && Math.hypot(it.x - x, it.z - z) <= t.reach) taken = it.page;
    }
    return taken;
  }

  /** Probe: placed, not yet found pages. */
  placed(): Array<{ id: string; x: number; z: number }> {
    return this.items
      .filter((it) => it.placed && !this.isFound(it.key))
      .map((it) => ({ id: it.page.id, x: it.x, z: it.z }));
  }

  render(dt: number, px: number, pz: number): void {
    this.time += dt;
    const t = PAGE_TUNING;
    let n = 0;
    for (const it of this.items) {
      if (!it.placed || this.isFound(it.key)) continue;
      if (Math.hypot(it.x - px, it.z - pz) > t.drawDistance) continue;
      const phase = (it.x - it.z) * 0.29;
      this.q.setFromAxisAngle(this.up, this.time * 0.7 + phase);
      this.p.set(it.x, it.y + t.lift + Math.sin(this.time * 1.6 + phase) * 0.1, it.z);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(n++, this.m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.root.removeFromParent();
  }
}
