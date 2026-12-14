import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { NodeIO, type Primitive } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { FACADE_BASE_SCALE } from '../../src/content/facades.ts';
import { decodeTerrainTile, type TerrainTile } from '../../src/engine/streaming/ChunkFormat.ts';
import { tileHeightAt } from '../../src/engine/render/TerrainMesh.ts';
import { WorldManifestSchema } from '../../src/engine/streaming/Manifest.ts';

const ROOT = process.argv[2] ?? 'public/city';
const TOL = 0.05;
const manifest = WorldManifestSchema.parse(JSON.parse(await readFile(`${ROOT}/manifest.json`, 'utf8')));
const S = manifest.chunkSize;
const tiles = new Map<string, TerrainTile | null>();
async function tile(cx: number, cz: number): Promise<TerrainTile | null> {
  const k = `${cx}_${cz}`;
  if (!tiles.has(k)) {
    try {
      const b = gunzipSync(await readFile(`${ROOT}/terrain/${k}.binz`));
      tiles.set(k, decodeTerrainTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
    } catch {
      tiles.set(k, null);
    }
  }
  return tiles.get(k) ?? null;
}
async function terrain(x: number, z: number): Promise<number> {
  const cx = Math.floor(x / S);
  const cz = Math.floor(z / S);
  const t = await tile(cx, cz);
  return t ? tileHeightAt(t, cx * S, cz * S, x, z) : Number.NaN;
}

await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

interface Hit {
  gap: number;
  x: number;
  z: number;
  chunk: string;
  len: number;
  cx?: number;
  cz?: number;
  fall?: number;
  lx?: number;
  lz?: number;
}
const worst = new Map<string, Hit>();
/** Highest terrain over the wall bottom per building: the uphill side on a slope. */
const steep = new Map<string, Hit>();
let edges = 0;
let gappyEdges = 0;

async function probe(file: string, chunk: string, primName: string): Promise<void> {
  const raw = gunzipSync(await readFile(`${ROOT}/${file}`));
  const doc = await io.readBinary(new Uint8Array(raw));
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const mat = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives() as Primitive[]) {
      if (prim.getMaterial()?.getName() !== primName) continue;
      const pos = prim.getAttribute('POSITION');
      const fac = prim.getAttribute('_FACADE');
      const nrm = prim.getAttribute('NORMAL');
      const idx = prim.getIndices();
      if (!pos || !fac || !idx || !nrm) continue;
      const p: number[] = [0, 0, 0];
      const f: number[] = [0, 0, 0, 0];
      const nn: number[] = [0, 0, 0];
      const world = (i: number): [number, number, number] => {
        pos.getElement(i, p);
        const [x, y, z] = p as [number, number, number];
        return [
          mat[0] * x + mat[4] * y + mat[8] * z + mat[12],
          mat[1] * x + mat[5] * y + mat[9] * z + mat[13],
          mat[2] * x + mat[6] * y + mat[10] * z + mat[14],
        ];
      };
      const n = idx.getCount();
      for (let t = 0; t < n; t += 3) {
        const ids = [idx.getScalar(t), idx.getScalar(t + 1), idx.getScalar(t + 2)];
        nrm.getElement(ids[0] as number, nn);
        if (Math.abs(nn[1] ?? 0) > 0.2) continue;
        fac.getElement(ids[0] as number, f);
        // `_FACADE.x` is the floor line: the wall bottom on flat ground, above it on a slope (walls reach lower).
        const base = (f[0] ?? 0) * FACADE_BASE_SCALE;
        if (base < -300) continue; // props / roads
        const v = ids.map(world);
        const bottom = Math.min(...v.map((q) => q[1]));
        if (bottom > base + 0.05) continue; // roof-top extras
        const low = v.filter((q) => q[1] - bottom < 0.02);
        if (low.length !== 2) continue;
        const [a, b] = low as [[number, number, number], [number, number, number]];
        const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const steps = Math.max(1, Math.ceil(len / 0.25));
        let g = -Infinity;
        let gx = 0;
        let gz = 0;
        let rise = -Infinity;
        let rx = 0;
        let rz = 0;
        let fall = Infinity;
        let lx = 0;
        let lz = 0;
        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          const x = a[0] + (b[0] - a[0]) * u;
          const z = a[2] + (b[2] - a[2]) * u;
          const y = a[1] + (b[1] - a[1]) * u;
          const h = await terrain(x, z);
          if (Number.isNaN(h)) continue;
          if (h - base < fall) {
            fall = h - base;
            lx = x;
            lz = z;
          }
          if (h - base > rise) {
            rise = h - base;
            rx = x;
            rz = z;
          }
          if (y - h > g) {
            g = y - h;
            gx = x;
            gz = z;
          }
        }
        edges++;
        const key = `${chunk}:${f[2]?.toFixed(4)}:${base.toFixed(2)}`;
        const st = steep.get(key);
        const mx = (a[0] + b[0]) / 2;
        const mz = (a[2] + b[2]) / 2;
        if (!st) steep.set(key, { gap: rise, x: rx, z: rz, chunk, len: 1, cx: mx, cz: mz, fall, lx, lz });
        else {
          if (fall < (st.fall ?? Infinity)) Object.assign(st, { fall, lx, lz });
          if (rise > st.gap) Object.assign(st, { gap: rise, x: rx, z: rz });
          st.cx = ((st.cx ?? mx) * st.len + mx) / (st.len + 1);
          st.cz = ((st.cz ?? mz) * st.len + mz) / (st.len + 1);
          st.len++;
        }
        if (g <= TOL) continue;
        gappyEdges++;
        const prev = worst.get(key);
        if (!prev || g > prev.gap) worst.set(key, { gap: g, x: gx, z: gz, chunk, len: (prev?.len ?? 0) + len });
        else prev.len += len;
      }
    }
  }
}

const lod = process.argv.includes('--lod');
const t0 = performance.now();
if (lod) {
  for (const t of manifest.lod.tiles) await probe(`lod/${t}.glbz`, t, 'buildings_lod');
} else {
  for (const c of manifest.chunks) if (c.mesh) await probe(c.mesh, `${c.cx}_${c.cz}`, 'buildings');
}
const list = [...worst.values()].sort((p, q) => q.gap - p.gap);
const over = (m: number): number => list.filter((h) => h.gap > m).length;
console.log(
  `${lod ? 'LOD' : 'full'}: ${edges} wall-bottom edges, ${gappyEdges} with a gap > ${TOL} m; buildings with a gap: ` +
    `>${TOL} ${list.length}, >0.2 ${over(0.2)}, >0.5 ${over(0.5)}, >1 ${over(1)}, >2 ${over(2)} ` +
    `(${((performance.now() - t0) / 1000).toFixed(0)} s)`,
);
for (const h of list.slice(0, Number(process.env['TOP'] ?? 25)))
  console.log(
    `gap ${h.gap.toFixed(2)} m  world (${h.x.toFixed(1)}, ${h.z.toFixed(1)})  chunk ${h.chunk}  gappy edge ${h.len.toFixed(1)} m`,
  );
if (process.argv.includes('--steep')) {
  const st = [...steep.values()].sort((p, q) => q.gap - p.gap);
  console.log(
    `steep: buildings with the terrain over their floor line by > 1 m ${st.filter((h) => h.gap > 1).length}, > 2 m ${st.filter((h) => h.gap > 2).length}, > 4 m ${st.filter((h) => h.gap > 4).length}`,
  );
  for (const h of st.slice(0, 40))
    console.log(
      `rise ${h.gap.toFixed(2)} m  uphill (${h.x.toFixed(1)}, ${h.z.toFixed(1)})  centre (${h.cx?.toFixed(1)}, ${h.cz?.toFixed(1)})  downhill (${h.lx?.toFixed(1)}, ${h.lz?.toFixed(1)})  chunk ${h.chunk}`,
    );
}
