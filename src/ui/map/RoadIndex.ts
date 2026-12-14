import type { CityMap } from '../../engine/streaming/MapFormat';

/** Uniform grid over map roads for fast "roads in this rectangle" queries (minimap, zoomed-in full map). */
export class RoadIndex {
  private readonly cells = new Map<number, number[]>();
  private readonly stamp: Uint32Array;
  private query = 0;

  constructor(
    private readonly map: CityMap,
    readonly cellSize = 250,
  ) {
    this.stamp = new Uint32Array(map.roads.length);
    map.roads.forEach((r, i) => {
      let minX = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxZ = -Infinity;
      for (let k = 0; k < r.pointCount; k++) {
        const x = map.points[(r.pointStart + k) * 2] ?? 0;
        const z = map.points[(r.pointStart + k) * 2 + 1] ?? 0;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
      for (let cz = this.ci(minZ); cz <= this.ci(maxZ); cz++) {
        for (let cx = this.ci(minX); cx <= this.ci(maxX); cx++) {
          const key = this.key(cx, cz);
          const list = this.cells.get(key);
          if (list) list.push(i);
          else this.cells.set(key, [i]);
        }
      }
    });
  }

  private ci(v: number): number {
    return Math.floor(v / this.cellSize);
  }

  private key(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  /** Indices of roads whose bounding box may touch the rectangle; each road once, in map (draw) order. */
  roadsIn(minX: number, minZ: number, maxX: number, maxZ: number): number[] {
    this.query = (this.query + 1) >>> 0 || 1;
    const out: number[] = [];
    for (let cz = this.ci(minZ); cz <= this.ci(maxZ); cz++) {
      for (let cx = this.ci(minX); cx <= this.ci(maxX); cx++) {
        for (const i of this.cells.get(this.key(cx, cz)) ?? []) {
          if (this.stamp[i] === this.query) continue;
          this.stamp[i] = this.query;
          out.push(i);
        }
      }
    }
    return out.sort((a, b) => a - b);
  }

  get roadCount(): number {
    return this.map.roads.length;
  }
}
