/** Top-down triangles in a bucket grid, for "is this x/z covered" queries (walk cutting). Pure; unit-tested. */
export class TriIndex {
  private readonly tris: number[] = [];
  private readonly cells = new Map<number, number[]>();
  private minX = Infinity;
  private maxX = -Infinity;
  private minZ = Infinity;
  private maxZ = -Infinity;

  /** `pad`: metres every triangle counts as grown on all sides (a wall stands a little outside its roof edge). */
  constructor(
    private readonly cell = 8,
    private readonly pad = 0,
  ) {}

  get count(): number {
    return this.tris.length / 9;
  }

  /** The y values are the corners' heights: queries can ask for a surface a given distance above a walker. */
  add(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    ay: number,
    by: number,
    cy: number,
  ): void {
    const id = this.tris.length / 9;
    this.minX = Math.min(this.minX, ax, bx, cx);
    this.maxX = Math.max(this.maxX, ax, bx, cx);
    this.minZ = Math.min(this.minZ, az, bz, cz);
    this.maxZ = Math.max(this.maxZ, az, bz, cz);
    this.tris.push(ax, az, bx, bz, cx, cz, ay, by, cy);
    const c = this.cell;
    const p = this.pad;
    const i1 = Math.floor((Math.max(ax, bx, cx) + p) / c);
    const j1 = Math.floor((Math.max(az, bz, cz) + p) / c);
    for (let j = Math.floor((Math.min(az, bz, cz) - p) / c); j <= j1; j++) {
      for (let i = Math.floor((Math.min(ax, bx, cx) - p) / c); i <= i1; i++) {
        const key = j * 65536 + i;
        const list = this.cells.get(key);
        if (list) list.push(id);
        else this.cells.set(key, [id]);
      }
    }
  }

  /** A triangle covers (x, z) with its surface height there in [yLo, yHi] (any height when omitted). */
  covers(x: number, z: number, yLo = -Infinity, yHi = Infinity): boolean {
    const m = this.pad;
    if (x < this.minX - m || x > this.maxX + m || z < this.minZ - m || z > this.maxZ + m) return false;
    const list = this.cells.get(Math.floor(z / this.cell) * 65536 + Math.floor(x / this.cell));
    if (!list) return false;
    const t = this.tris;
    for (const id of list) {
      const k = id * 9;
      const ax = t[k] as number;
      const az = t[k + 1] as number;
      const bx = t[k + 2] as number;
      const bz = t[k + 3] as number;
      const cx = t[k + 4] as number;
      const cz = t[k + 5] as number;
      const d1 = (bx - ax) * (z - az) - (bz - az) * (x - ax);
      const d2 = (cx - bx) * (z - bz) - (cz - bz) * (x - bx);
      const d3 = (ax - cx) * (z - cz) - (az - cz) * (x - cx);
      // Signed distances to the edges (positive inside for one winding, negative for the other).
      const s = d1 + d2 + d3 >= 0 ? 1 : -1;
      const p = this.pad;
      if (
        s * d1 < -p * Math.hypot(bx - ax, bz - az) ||
        s * d2 < -p * Math.hypot(cx - bx, cz - bz) ||
        s * d3 < -p * Math.hypot(ax - cx, az - cz)
      )
        continue;
      if (yLo === -Infinity && yHi === Infinity) return true;
      const sum = d1 + d2 + d3;
      const y =
        sum === 0
          ? (t[k + 6] as number)
          : (d2 * (t[k + 6] as number) + d3 * (t[k + 7] as number) + d1 * (t[k + 8] as number)) / sum;
      if (y >= yLo && y <= yHi) return true;
    }
    return false;
  }
}
