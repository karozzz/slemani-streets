import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { LANDMARK_OVERRIDES, type LandmarkOverride } from '../../src/content/landmarkModels.ts';
import { headingYaw, orientedFrame } from '../../src/game/world/LandmarkFootprint.ts';
import { clusterHits, loadGlbz, terrainSampler, worldToBlender, type Hit, type Mesh } from './audit.ts';

/**
 * Face audit of the packed landmark models (the "holes up close" report):
 *
 *     npm run landmark:faces -- <id> [<id> …] | --all
 *
 * Per triangle of `public/models/<id>.glbz` placed as the game places it:
 * - OPEN: a single-sided face whose back looks at open space (5 rays behind it reach the sky, or the front of
 *   another surface more than a camera's width away, over the terrain). With a front-face-only material these
 *   are holes from that side; LandmarkMaterial draws both sides, so they are listed for the modeller, not fatal.
 * - INWARD: a face whose back looks at the sky (3 of 5 rays) while every ray from its front ends inside a solid:
 *   its normal points into the building (nested shells, a soffit under an open slab, can also read so).
 * - ZFIGHT: another face lies in the same plane within 5 mm (a decal flush on a wall, a back-to-back pair) and the
 *   face's front looks at open space: the two depth-fight (flicker) where both are drawn. Listed, not fatal.
 * - FLIPPED: the winding disagrees with the shading normal. Both-sided drawing lights a face by its winding, so
 *   these show black / unlit from the side they are meant to be seen from: the audit fails on any.
 * Prints the totals and the biggest OPEN / ZFIGHT / FLIPPED clusters (Blender XY, in 5 m cells cut at 20 m), and
 * writes ~/Documents/ErbilLandmarks/audit/<id>.faces.json. Exit status 1 when any model has FLIPPED faces.
 */

const ROOT = `${homedir()}/Documents/ErbilLandmarks`;
/** Faces smaller than this (m²) are skipped: rivets and seams nobody can see a hole in. */
const MIN_AREA = 0.02;
/** A surface closer than this behind a face backs it (a decal, a coplanar skin): no camera fits there. */
const CAMERA_ROOM = 0.6;
const REACH = 80;
const TILT = (35 * Math.PI) / 180;
/** Of the 5 rays behind a face, how many must be open for the face to count as OPEN. */
const MIN_OPEN = 3;
const FLIP_DOT = -0.3;
const TOP = 6;

export type RayResult = 'sky' | 'open' | 'closed' | 'backed';

/**
 * What a ray from a face meets (pure; unit-tested): nothing (`hitDistance` null) is open sky, unless it runs into
 * the terrain; the back of a face means the ray is inside a solid; the front of a face is open space when there is
 * camera room before it, otherwise the face is backed by it.
 */
export function classifyRay(
  hitDistance: number | null,
  dirDotHitNormal: number,
  intoTerrain: boolean,
  room = CAMERA_ROOM,
): RayResult {
  if (hitDistance === null) return intoTerrain ? 'closed' : 'sky';
  if (dirDotHitNormal > 0) return 'closed';
  return hitDistance < room ? 'backed' : 'open';
}

interface Report {
  id: string;
  tris: number;
  open: { tris: number; m2: number };
  inward: { tris: number; m2: number };
  flipped: { tris: number; m2: number };
  zfight: { tris: number; m2: number };
  openClusters: Row[];
  zfightClusters: Row[];
  flippedClusters: Row[];
}

interface Row {
  blender: [number, number, number];
  world: [number, number];
  size: [number, number];
  tris: number;
  /** Horizontal direction (x, z) the worst face's back looks to: stand there to see the hole. */
  backTo: [number, number] | null;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

function auditModel(o: LandmarkOverride, m: Mesh, height: (x: number, z: number) => number): Report {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(m.positions, 3));
  g.setIndex(new BufferAttribute(m.indices, 1));
  const bvh = new MeshBVH(g);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const n = new Vector3();
  const s = new Vector3();
  const centre = new Vector3();
  const ray = new Ray();
  const dirs = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  const t1 = new Vector3();
  const t2 = new Vector3();
  const vtx = (i: number, out: Vector3): Vector3 =>
    out.set(m.positions[i * 3] ?? 0, m.positions[i * 3 + 1] ?? 0, m.positions[i * 3 + 2] ?? 0);

  const intoTerrain = (o: Vector3, d: Vector3): boolean => {
    for (let t = 1; t <= REACH; t += 1) {
      const y = o.y + d.y * t;
      if (y < height(o.x + d.x * t, o.z + d.z * t) - 0.05) return true;
    }
    return false;
  };
  const cast = (origin: Vector3, dir: Vector3): RayResult => {
    ray.origin.copy(origin).addScaledVector(dir, 0.004);
    ray.direction.copy(dir);
    const hit = bvh.raycastFirst(ray, DoubleSide);
    if (!hit || hit.distance > REACH) return classifyRay(null, 0, intoTerrain(ray.origin, dir));
    const hn = hit.face?.normal;
    return classifyRay(hit.distance, hn ? dir.dot(hn) : -1, false);
  };
  /** The five ray directions round `axis`: the axis itself and four tilted by TILT. */
  const fan = (axis: Vector3): Vector3[] => {
    t1.set(Math.abs(axis.y) < 0.9 ? 0 : 1, Math.abs(axis.y) < 0.9 ? 1 : 0, 0)
      .cross(axis)
      .normalize();
    t2.copy(axis).cross(t1);
    const cs = Math.cos(TILT);
    const sn = Math.sin(TILT);
    dirs[0]?.copy(axis);
    dirs[1]?.copy(axis).multiplyScalar(cs).addScaledVector(t1, sn);
    dirs[2]?.copy(axis).multiplyScalar(cs).addScaledVector(t1, -sn);
    dirs[3]?.copy(axis).multiplyScalar(cs).addScaledVector(t2, sn);
    dirs[4]?.copy(axis).multiplyScalar(cs).addScaledVector(t2, -sn);
    return dirs;
  };

  const open: Hit[] = [];
  const flipped: Hit[] = [];
  const zfight: Hit[] = [];
  const area = { open: 0, inward: 0, flipped: 0, zfight: 0 };
  const count = { open: 0, inward: 0, flipped: 0, zfight: 0 };
  /** Another face in this face's plane (within 5 mm, either facing), found by a ray from 1 cm in front through it. */
  const coincident = (): boolean => {
    ray.origin.copy(centre).addScaledVector(n, 0.01);
    ray.direction.copy(n).negate();
    let hits = 0;
    for (const h of bvh.raycast(ray, DoubleSide)) if (Math.abs(h.distance - 0.01) < 0.005) hits++;
    return hits > 1;
  };
  const tris = m.indices.length / 3;
  for (let t = 0; t < tris; t++) {
    const ia = m.indices[t * 3] ?? 0;
    const ib = m.indices[t * 3 + 1] ?? 0;
    const ic = m.indices[t * 3 + 2] ?? 0;
    vtx(ia, a);
    vtx(ib, b);
    vtx(ic, c);
    n.subVectors(c, b).cross(t1.subVectors(a, b));
    const twice = n.length();
    const ar = twice / 2;
    if (ar < MIN_AREA) continue;
    n.divideScalar(twice);
    centre.copy(a).add(b).add(c).divideScalar(3);
    if (centre.y < height(centre.x, centre.z) - 0.05) continue;
    if (m.normals) {
      s.set(0, 0, 0);
      for (const i of [ia, ib, ic]) s.x += m.normals[i * 3] ?? 0;
      for (const i of [ia, ib, ic]) s.y += m.normals[i * 3 + 1] ?? 0;
      for (const i of [ia, ib, ic]) s.z += m.normals[i * 3 + 2] ?? 0;
      if (s.normalize().dot(n) < FLIP_DOT) {
        count.flipped++;
        area.flipped += ar;
        flipped.push({ x: centre.x, y: centre.y, z: centre.z, off: ar });
      }
    }
    if (coincident() && cast(centre, n) !== 'closed') {
      count.zfight++;
      area.zfight += ar;
      zfight.push({ x: centre.x, y: centre.y, z: centre.z, off: ar });
    }
    const back = n.clone().negate();
    let openRays = 0;
    let skyRays = 0;
    for (const d of fan(back)) {
      const r = cast(centre, d);
      if (r === 'open' || r === 'sky') openRays++;
      if (r === 'sky') skyRays++;
    }
    if (openRays < MIN_OPEN) continue;
    count.open++;
    area.open += ar;
    open.push({ x: centre.x, y: centre.y, z: centre.z, off: ar, open: [back.x, back.z] });
    if (skyRays >= MIN_OPEN && fan(n).every((d) => cast(centre, d) === 'closed')) {
      count.inward++;
      area.inward += ar;
    }
  }
  const rect = orientedFrame(o.footprint);
  const [ox, oz] = o.asset?.origin ?? [rect.cx, rect.cz];
  const place = { x: ox, z: oz, groundY: o.groundY, heading: o.asset?.heading ?? 180 };
  const rows = (hits: Hit[]): Row[] =>
    clusterHits(hits, 5, 20).map((cl) => {
      const [bx, by, bz] = worldToBlender(place, cl.cx, cl.worst.y, cl.cz);
      return {
        blender: [r2(bx), r2(by), r2(bz)],
        world: [r2(cl.cx), r2(cl.cz)],
        size: [r2(cl.sizeX), r2(cl.sizeZ)],
        tris: cl.n,
        backTo: cl.worst.open ? [r2(cl.worst.open[0]), r2(cl.worst.open[1])] : null,
      };
    });
  return {
    id: o.id,
    tris,
    open: { tris: count.open, m2: r2(area.open) },
    inward: { tris: count.inward, m2: r2(area.inward) },
    flipped: { tris: count.flipped, m2: r2(area.flipped) },
    zfight: { tris: count.zfight, m2: r2(area.zfight) },
    zfightClusters: rows(zfight),
    openClusters: rows(open),
    flippedClusters: rows(flipped),
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const hand = LANDMARK_OVERRIDES.filter((o) => o.asset);
  const picked = args.includes('--all') ? hand : hand.filter((o) => args.includes(o.id));
  if (picked.length === 0) throw new Error('usage: npm run landmark:faces -- <id>… | --all');
  mkdirSync(`${ROOT}/audit`, { recursive: true });
  let failed = 0;
  for (const o of picked) {
    const asset = o.asset;
    if (!asset) continue;
    const rect = orientedFrame(o.footprint);
    const [x, z] = asset.origin ?? [rect.cx, rect.cz];
    const place = new Matrix4().makeRotationY(headingYaw(asset.heading)).setPosition(x, o.groundY, z);
    const full = await loadGlbz(o.id, place);
    if (!full) throw new Error(`public/models/${o.id}.glbz is missing`);
    const p = full.model.positions;
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      minX = Math.min(minX, p[i] ?? 0);
      maxX = Math.max(maxX, p[i] ?? 0);
      minZ = Math.min(minZ, p[i + 2] ?? 0);
      maxZ = Math.max(maxZ, p[i + 2] ?? 0);
    }
    const height = terrainSampler(minX - REACH, minZ - REACH, maxX + REACH, maxZ + REACH);
    const rep = auditModel(o, full.model, height);
    if (rep.flipped.tris > 0) failed++;
    console.log(
      `${rep.id}: ${rep.tris} tris · OPEN ${rep.open.tris} tris ${rep.open.m2} m² (INWARD ${rep.inward.tris}, ${rep.inward.m2} m²) · ZFIGHT ${rep.zfight.tris} tris ${rep.zfight.m2} m² · FLIPPED ${rep.flipped.tris} tris ${rep.flipped.m2} m²`,
    );
    for (const r of rep.openClusters.slice(0, TOP))
      console.log(
        `  OPEN    blender ${r.blender.join(', ').padEnd(22)} size ${r.size.join('x').padEnd(12)} ${r.tris} tris`,
      );
    for (const r of rep.zfightClusters.slice(0, TOP))
      console.log(
        `  ZFIGHT  blender ${r.blender.join(', ').padEnd(22)} size ${r.size.join('x').padEnd(12)} ${r.tris} tris`,
      );
    for (const r of rep.flippedClusters.slice(0, TOP))
      console.log(
        `  FLIPPED blender ${r.blender.join(', ').padEnd(22)} size ${r.size.join('x').padEnd(12)} ${r.tris} tris`,
      );
    writeFileSync(`${ROOT}/audit/${rep.id}.faces.json`, JSON.stringify(rep, null, 1));
  }
  if (failed > 0) {
    console.error(`${failed} model(s) have FLIPPED faces (winding against the normal): fix them in the .blend`);
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
