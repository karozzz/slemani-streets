/**
 * Headless tree triangle count per quality tier (backlog 21): for a few real focus chunks, the streamed tree
 * triangles inside each tier's chunk radius with the old baked blobs, with every tree at full species detail, and
 * with the far LOD (TREE_LOD.farFrom.high). Prints numbers only. Usage: npx tsx tools/perf/treeTris.ts [public/city]
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { TREE_CONTEXT, TREE_LOD, TREE_SPECIES } from '../../src/content/trees';
import { TIERS } from '../../src/engine/render/QualityTiers';
import { decodeNav, type NavData } from '../../src/engine/nav/NavData';
import { decodeProps, type PropRecord } from '../../src/engine/streaming/ChunkFormat';
import { assignTreeSpecies, treeCellIndex, treesNear, type PropTree } from '../../src/engine/streaming/treeSpecies';
import { treeMesh } from '../../src/game/world/treeModels';

const dir = process.argv[2] ?? 'public/city';
const read = (f: string): ArrayBuffer => {
  const b = readFileSync(join(dir, f));
  const raw = f.endsWith('z') ? gunzipSync(b) : b;
  return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
};

interface Entry {
  cx: number;
  cz: number;
  props: string | null;
  nav: string | null;
}
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
  chunkSize: number;
  chunks: Entry[];
  propLibrary: string;
  propTypes: string[];
};
const size = manifest.chunkSize;

// Triangles per baked library mesh, from the GLB JSON chunk (index accessor counts; no meshopt decode needed).
const glb = new DataView(read(manifest.propLibrary));
const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb.buffer, 20, glb.getUint32(12, true)))) as {
  nodes: Array<{ name?: string; mesh?: number }>;
  meshes: Array<{ primitives: Array<{ indices?: number }> }>;
  accessors: Array<{ count: number }>;
};
const libTris = new Map<string, number>();
for (const n of json.nodes) {
  if (n.name === undefined || n.mesh === undefined) continue;
  const prims = json.meshes[n.mesh]?.primitives ?? [];
  libTris.set(
    n.name,
    prims.reduce((s, p) => s + (json.accessors[p.indices ?? -1]?.count ?? 0) / 3, 0),
  );
}

// Same library layout as City.load: baked types, then each species followed by its far mesh.
const library: Array<{ tree?: PropTree; tris: number }> = manifest.propTypes.map((n) => ({
  tris: libTris.get(n) ?? 0,
  ...(n.startsWith('tree_') ? { tree: { kind: 'generic', ...TREE_CONTEXT.reach } as const } : {}),
}));
for (const sp of TREE_SPECIES) {
  library.push({ tris: treeMesh(sp, true).index.length / 3 });
  const far = library.length - 1;
  const w = { boulevard: TREE_CONTEXT.boulevard[sp] ?? 0, street: TREE_CONTEXT.street[sp] ?? 0 };
  library.push({
    tris: treeMesh(sp).index.length / 3,
    tree: { kind: 'species', ...w, park: TREE_CONTEXT.park[sp] ?? 0, far },
  });
}

const byKey = new Map(manifest.chunks.map((c) => [`${c.cx}_${c.cz}`, c]));
const navOf = (c: Entry | undefined): NavData | null => (c?.nav ? decodeNav(read(c.nav)) : null);
const treesCache = new Map<string, { baked: PropRecord[]; typed: readonly PropRecord[] }>();
function chunkTrees(c: Entry): { baked: PropRecord[]; typed: readonly PropRecord[] } {
  const key = `${c.cx}_${c.cz}`;
  let hit = treesCache.get(key);
  if (!hit) {
    const baked = c.props ? decodeProps(read(c.props)).filter((r) => library[r.type]?.tree) : [];
    const navs: NavData[] = [];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const n = navOf(byKey.get(`${c.cx + dx}_${c.cz + dz}`));
        if (n) navs.push(n);
      }
    hit = { baked, typed: assignTreeSpecies(baked, navs, library, c.cx * size, c.cz * size) };
    treesCache.set(key, hit);
  }
  return hit;
}

const tris = (rs: readonly PropRecord[], far = false): number =>
  rs.reduce((s, r) => {
    const e = library[r.type];
    const t = e?.tree;
    return s + (far && t?.kind === 'species' && t.far !== undefined ? (library[t.far]?.tris ?? 0) : (e?.tris ?? 0));
  }, 0);

// Focus chunks: the one with the most trees (park), the busiest by props near the city centre, and the median.
const withProps = manifest.chunks.filter((c) => c.props);
const counted = withProps.map((c) => ({
  c,
  n: decodeProps(read(c.props ?? '')).filter((r) => library[r.type]?.tree).length,
}));
counted.sort((a, b) => b.n - a.n);
const centre = withProps.reduce((best, c) => (Math.hypot(c.cx, c.cz) < Math.hypot(best.cx, best.cz) ? c : best));
const foci: Array<[string, Entry]> = [
  ['most trees', counted[0]?.c ?? centre],
  ['centre', centre],
  ['median trees', counted[Math.floor(counted.length / 2)]?.c ?? centre],
];

console.log(
  `species tris near/far: ${TREE_SPECIES.map((s) => `${s} ${treeMesh(s).index.length / 3}/${treeMesh(s, true).index.length / 3}`).join(', ')}`,
);
console.log(`farFrom ${TREE_LOD.farFrom} m, chunk ${size} m, ${TREE_LOD.cells}×${TREE_LOD.cells} tree cells`);
console.log('focus                 tier    chunks trees  blobs   allNear chunkLOD  cellLOD  (one chunk: blobs/near)');
const n = TREE_LOD.cells;
const cell = size / n;
/** Same switch as ChunkManager.switchTreeLod: each tree goes far by its own cell's distance from (x, z). */
const cellLod = (c: Entry, rs: readonly PropRecord[], x: number, z: number): number =>
  rs.reduce((s, r) => {
    const k = treeCellIndex(r.x, r.z, cell, n);
    return s + tris([r], !treesNear(c.cx * n + (k % n), c.cz * n + Math.floor(k / n), cell, x, z, TREE_LOD.farFrom.high));
  }, 0);
for (const [label, f] of foci) {
  const one = chunkTrees(f);
  for (const tier of Object.values(TIERS)) {
    const x = (f.cx + 0.5) * size;
    const z = (f.cz + 0.5) * size;
    let n = 0;
    let trees = 0;
    let blobs = 0;
    let near = 0;
    let lod = 0;
    let cells = 0;
    for (const c of withProps) {
      if (Math.hypot((c.cx + 0.5) * size - x, (c.cz + 0.5) * size - z) > tier.chunkRadius) continue;
      const t = chunkTrees(c);
      n++;
      trees += t.typed.length;
      blobs += tris(t.baked);
      near += tris(t.typed);
      lod += tris(t.typed, !treesNear(c.cx, c.cz, size, x, z, TREE_LOD.farFrom.high));
      cells += cellLod(c, t.typed, x, z);
    }
    console.log(
      `${`${label} ${f.cx},${f.cz}`.padEnd(22)}${tier.id.padEnd(8)}${String(n).padStart(6)} ${String(trees).padStart(6)} ${String(blobs).padStart(7)} ${String(near).padStart(9)} ${String(lod).padStart(8)} ${String(cells).padStart(8)}  (${tris(one.baked)}/${tris(one.typed)})`,
    );
  }
}
