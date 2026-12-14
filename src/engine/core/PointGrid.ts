/**
 * Allocation-free neighbour queries for crowds and traffic (rebuilt every step). Pure; unit-tested.
 * `PointList` holds moving points in flat typed arrays; `PointGrid` buckets them in a uniform grid hashed into a
 * fixed table, so a step that rebuilds and queries it creates no garbage.
 */
export class PointList {
  x: Float64Array;
  z: Float64Array;
  vx: Float64Array;
  vz: Float64Array;
  count = 0;

  constructor(capacity = 64) {
    this.x = new Float64Array(capacity);
    this.z = new Float64Array(capacity);
    this.vx = new Float64Array(capacity);
    this.vz = new Float64Array(capacity);
  }

  clear(): void {
    this.count = 0;
  }

  push(x: number, z: number, vx: number, vz: number): void {
    if (this.count === this.x.length) this.grow();
    const i = this.count++;
    this.x[i] = x;
    this.z[i] = z;
    this.vx[i] = vx;
    this.vz[i] = vz;
  }

  private grow(): void {
    const n = this.x.length * 2;
    const copy = (a: Float64Array): Float64Array => {
      const b = new Float64Array(n);
      b.set(a);
      return b;
    };
    this.x = copy(this.x);
    this.z = copy(this.z);
    this.vx = copy(this.vx);
    this.vz = copy(this.vz);
  }
}

export class PointGrid {
  private readonly head: Int32Array;
  private next: Int32Array;
  private cellX: Int32Array;
  private cellZ: Int32Array;
  private readonly mask: number;
  /** Indices found by the last `query` (valid until the next one). */
  result: Int32Array;
  resultCount = 0;
  private list: PointList | null = null;

  /** `buckets` must be a power of two. */
  constructor(
    readonly cellSize: number,
    buckets = 1024,
  ) {
    this.head = new Int32Array(buckets).fill(-1);
    this.mask = buckets - 1;
    this.next = new Int32Array(64);
    this.cellX = new Int32Array(64);
    this.cellZ = new Int32Array(64);
    this.result = new Int32Array(64);
  }

  private bucket(cx: number, cz: number): number {
    return (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & this.mask;
  }

  /** Indexes every point of `list` (call again whenever the list changes). */
  build(list: PointList): void {
    this.list = list;
    this.head.fill(-1);
    if (this.next.length < list.count) {
      const n = Math.max(list.count, this.next.length * 2);
      this.next = new Int32Array(n);
      this.cellX = new Int32Array(n);
      this.cellZ = new Int32Array(n);
    }
    const inv = 1 / this.cellSize;
    for (let i = 0; i < list.count; i++) {
      const cx = Math.floor((list.x[i] ?? 0) * inv);
      const cz = Math.floor((list.z[i] ?? 0) * inv);
      this.cellX[i] = cx;
      this.cellZ[i] = cz;
      const b = this.bucket(cx, cz);
      this.next[i] = this.head[b] ?? -1;
      this.head[b] = i;
    }
  }

  /** Points inside the axis-aligned box; results in `result[0 .. resultCount)`. */
  query(minX: number, minZ: number, maxX: number, maxZ: number): number {
    this.resultCount = 0;
    const list = this.list;
    if (!list || list.count === 0) return 0;
    const inv = 1 / this.cellSize;
    const cx0 = Math.floor(minX * inv);
    const cx1 = Math.floor(maxX * inv);
    const cz0 = Math.floor(minZ * inv);
    const cz1 = Math.floor(maxZ * inv);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let i = this.head[this.bucket(cx, cz)] ?? -1; i >= 0; i = this.next[i] ?? -1) {
          // Another cell can share the bucket: only report points of this cell, inside the box.
          if (this.cellX[i] !== cx || this.cellZ[i] !== cz) continue;
          const x = list.x[i] ?? 0;
          const z = list.z[i] ?? 0;
          if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
          if (this.resultCount === this.result.length) {
            const r = new Int32Array(this.result.length * 2);
            r.set(this.result);
            this.result = r;
          }
          this.result[this.resultCount++] = i;
        }
      }
    }
    return this.resultCount;
  }
}
