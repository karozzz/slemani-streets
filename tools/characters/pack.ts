import { execFileSync } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { meshopt, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

/**
 * Packs a character dump (`tools/characters/build_character.py` → `data/characters/<id>.{json,bin,_albedo.png,
 * _normal.png}`) into `public/models/characters/<id>.glbz` (meshopt + gzip, three LOD meshes `lod0..2`, joints in the
 * scene extras) and two KTX2 textures made with `basisu` (ADR-045): albedo ETC1S sRGB with alpha, normal UASTC.
 */
interface Dump {
  id: string;
  joints: Record<string, [number, number, number]>;
  height: number;
  lods: { name: string; corners: number; triangles: number }[];
}

const id = process.argv[2] ?? 'man_casual';
const src = `data/characters/${id}`;
const dump = JSON.parse(await readFile(`${src}.json`, 'utf8')) as Dump;
const bin = await readFile(`${src}.bin`);
let offset = 0;
const take = (length: number): ArrayBuffer => {
  const slice = bin.buffer.slice(bin.byteOffset + offset, bin.byteOffset + offset + length);
  offset += length;
  return slice as ArrayBuffer;
};

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene(id).setExtras({ joints: dump.joints, height: dump.height });
for (const lod of dump.lods) {
  const n = lod.corners;
  const accessor = (type: 'VEC2' | 'VEC3' | 'VEC4', array: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>) =>
    doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(take(n * 12))))
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array(take(n * 12))))
    .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array(take(n * 8))))
    // (bone A, bone B, weight A, weight B) as bytes: bones index POSE_BONE_NAMES, weights sum to 255.
    .setAttribute('_SKIN', accessor('VEC4', new Uint8Array(take(n * 4))))
    // (crowd limb id, colour slot, variant tag: 0 always, 1–3 hair style, 4 moustache, 5 beard).
    .setAttribute('_RIG', accessor('VEC3', new Uint8Array(take(n * 3))));
  scene.addChild(doc.createNode(lod.name).setMesh(doc.createMesh(lod.name).addPrimitive(prim)));
}
if (offset !== bin.byteLength) throw new Error(`${id}.bin is ${bin.byteLength} bytes, the header describes ${offset}`);

await MeshoptEncoder.ready;
await doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 14 }));
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const packed = gzipSync(await io.writeBinary(doc), { level: 9 });
const out = 'public/models/characters';
await mkdir(out, { recursive: true });
await writeFile(`${out}/${id}.glbz`, packed);

const basisu = (args: string[]): void => {
  execFileSync('basisu', args, { stdio: 'ignore' });
};
basisu([
  '-ktx2',
  '-mipmap',
  '-srgb',
  '-q',
  '200',
  '-comp_level',
  '2',
  `${src}_albedo.png`,
  '-output_file',
  `${out}/${id}_albedo.ktx2`,
]);
basisu([
  '-ktx2',
  '-mipmap',
  '-uastc',
  '-uastc_rdo_l',
  '1.0',
  '-linear',
  '-normal_map',
  `${src}_normal.png`,
  '-output_file',
  `${out}/${id}_normal.ktx2`,
]);
const size = async (f: string): Promise<string> => `${((await stat(f)).size / 1024).toFixed(0)} kB`;
console.log(
  `${id}: ${dump.lods.map((l) => `${l.name} ${l.triangles} tris`).join(', ')}; glbz ${await size(`${out}/${id}.glbz`)}, ` +
    `albedo ${await size(`${out}/${id}_albedo.ktx2`)}, normal ${await size(`${out}/${id}_normal.ktx2`)}`,
);
