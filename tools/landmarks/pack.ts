import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { meshopt, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

/**
 * Packs a Blender landmark dump (`tools/landmarks/export_*.py` → `data/landmarks/<id>.{json,bin}`) into
 * `public/models/<id>.glbz` (ADR-037): one `model` mesh for LandmarkMaterial (COLOR_0 + `_SURFACE` = roughness,
 * glass, emissive; `_CLASS` = texture class where the dump has one) and one `collider` mesh (none for a LOD), welded,
 * meshopt-compressed and gzipped like the city chunks. A textured dump (photogrammetry scans) adds TEXCOORD_0 and
 * embeds its WebP texture as the model's base colour map.
 */
interface Dump {
  vertices: number;
  triangles: number;
  colliderVertices: number;
  colliderTriangles: number;
  height: number;
  /** UVs follow the collider block in the .bin. */
  uvs?: boolean;
  /** WebP file next to the dump, embedded as the base colour texture. */
  texture?: string | null;
  /** A colour-slot byte per vertex follows (instanced vehicles / props): written as the `_PART` attribute. */
  parts?: boolean;
  /** A rig byte per vertex follows the parts (characters, build_bodies.py): written as the `_RIG` attribute. */
  rig?: boolean;
  /** A per-vertex texture class block follows the collider (export_landmark.py TEXTURE_CLASSES, ADR-044). */
  classes?: boolean;
}

const id = process.argv[2] ?? 'grand_millennium';
const dump = JSON.parse(await readFile(`data/landmarks/${id}.json`, 'utf8')) as Dump;
const bin = await readFile(`data/landmarks/${id}.bin`);
let offset = 0;
const bytes = (length: number): ArrayBuffer => {
  const slice = bin.buffer.slice(bin.byteOffset + offset, bin.byteOffset + offset + length);
  offset += length;
  return slice as ArrayBuffer;
};
const n = dump.vertices;
const positions = new Float32Array(bytes(n * 12));
const normals = new Float32Array(bytes(n * 12));
const colours = new Uint8Array(bytes(n * 3));
const surfaces = new Uint8Array(bytes(n * 3));
const indices = new Uint32Array(bytes(dump.triangles * 12));
const colliderPositions = new Float32Array(bytes(dump.colliderVertices * 12));
const colliderIndices = new Uint32Array(bytes(dump.colliderTriangles * 12));
const uvs = dump.uvs ? new Float32Array(bytes(n * 8)) : null;
const parts = dump.parts ? new Uint8Array(bytes(n)) : null;
const rig = dump.rig ? new Uint8Array(bytes(n)) : null;
const classes = dump.classes ? new Uint8Array(bytes(n)) : null;
if (offset !== bin.byteLength) throw new Error(`${id}.bin is ${bin.byteLength} bytes, the header describes ${offset}`);

const doc = new Document();
const buffer = doc.createBuffer();
const vec3 = (array: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>) =>
  doc
    .createAccessor()
    .setType('VEC3')
    .setArray(array)
    .setNormalized(array instanceof Uint8Array)
    .setBuffer(buffer);
const scalar = (array: Uint32Array<ArrayBuffer>) =>
  doc.createAccessor().setType('SCALAR').setArray(array).setBuffer(buffer);
const model = doc
  .createPrimitive()
  .setAttribute('POSITION', vec3(positions))
  .setAttribute('NORMAL', vec3(normals))
  .setAttribute('COLOR_0', vec3(colours))
  .setAttribute('_SURFACE', vec3(surfaces))
  .setIndices(scalar(indices));
if (parts) {
  model.setAttribute('_PART', doc.createAccessor().setType('SCALAR').setArray(parts).setBuffer(buffer));
}
if (rig) {
  model.setAttribute('_RIG', doc.createAccessor().setType('SCALAR').setArray(rig).setBuffer(buffer));
}
if (uvs) {
  model.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uvs).setBuffer(buffer));
}
if (dump.texture) {
  const image = await readFile(`data/landmarks/${dump.texture}`);
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const map = doc.createTexture(id).setImage(new Uint8Array(image)).setMimeType('image/webp');
  model.setMaterial(doc.createMaterial(id).setBaseColorTexture(map).setRoughnessFactor(0.85).setMetallicFactor(0));
}
// Normalized: WebGL binds a plain u8 attribute as an integer input, which a float shader input rejects.
if (classes) {
  model.setAttribute(
    '_CLASS',
    doc.createAccessor().setType('SCALAR').setArray(classes).setNormalized(true).setBuffer(buffer),
  );
}
const scene = doc.createScene(id);
scene.addChild(doc.createNode('model').setMesh(doc.createMesh('model').addPrimitive(model)));
// A distance LOD (`<id>_lod`, ADR-041) has no collider: the full model's stays in charge of physics.
if (dump.colliderTriangles > 0) {
  const collider = doc
    .createPrimitive()
    .setAttribute('POSITION', vec3(colliderPositions))
    .setIndices(scalar(colliderIndices));
  scene.addChild(doc.createNode('collider').setMesh(doc.createMesh('collider').addPrimitive(collider)));
}

await MeshoptEncoder.ready;
await doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16 }));
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const packed = gzipSync(await io.writeBinary(doc), { level: 9 });
await mkdir('public/models', { recursive: true });
await writeFile(`public/models/${id}.glbz`, packed);
const welded = model.getAttribute('POSITION')?.getCount() ?? 0;
console.log(
  `${id}: ${dump.triangles} triangles, ${n} → ${welded} vertices, ${dump.height.toFixed(1)} m, ${(packed.byteLength / 1024).toFixed(0)} kB gzipped`,
);
