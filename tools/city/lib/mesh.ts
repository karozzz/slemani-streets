/** Indexed triangle mesh accumulator with automatic winding fix-up (front face = given normal). */
export class MeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  /** Vertex colour alpha (1 unless a step writes data into it, see `FACADE_DROP_RANGE`). */
  readonly alphas: number[] = [];
  readonly indices: number[] = [];
  /** Optional per-vertex extra data (`extraSize` floats per vertex), written as a custom glTF attribute. */
  readonly extra: number[] = [];

  constructor(readonly extraSize = 0) {}

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  vertex(
    x: number,
    y: number,
    z: number,
    n: readonly [number, number, number],
    c: readonly [number, number, number],
    extra?: readonly number[],
  ): number {
    this.positions.push(x, y, z);
    this.normals.push(n[0], n[1], n[2]);
    this.colors.push(c[0], c[1], c[2]);
    this.alphas.push(1);
    for (let i = 0; i < this.extraSize; i++) this.extra.push(extra?.[i] ?? 0);
    return this.vertexCount - 1;
  }

  /** Adds a triangle, swapping winding if its geometric normal opposes `facing`. */
  tri(a: number, b: number, c: number, facing: readonly [number, number, number]): void {
    const p = this.positions;
    const ax = p[a * 3] ?? 0;
    const ay = p[a * 3 + 1] ?? 0;
    const az = p[a * 3 + 2] ?? 0;
    const ux = (p[b * 3] ?? 0) - ax;
    const uy = (p[b * 3 + 1] ?? 0) - ay;
    const uz = (p[b * 3 + 2] ?? 0) - az;
    const vx = (p[c * 3] ?? 0) - ax;
    const vy = (p[c * 3 + 1] ?? 0) - ay;
    const vz = (p[c * 3 + 2] ?? 0) - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * facing[0] + ny * facing[1] + nz * facing[2] < 0) this.indices.push(a, c, b);
    else this.indices.push(a, b, c);
  }
}
