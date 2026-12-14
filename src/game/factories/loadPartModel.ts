import { BufferAttribute, BufferGeometry, Mesh } from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { fetchBinary } from '../../engine/streaming/fetchBinary';
import { LIMB_PIVOT_Y, limbCode, type PartMesh } from './meshKit';

/**
 * A float copy of a meshopt-packed geometry: its positions and normals are normalised integers, which would clamp
 * once the node's dequantisation transform is baked in.
 */
export function dequantized(src: BufferGeometry): BufferGeometry {
  const g = new BufferGeometry();
  for (const [name, a] of Object.entries(src.attributes)) {
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++)
      for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
    g.setAttribute(name, new BufferAttribute(out, a.itemSize));
  }
  g.setIndex(src.getIndex());
  return g;
}

/**
 * Loads a Blender model packed with colour slots (`_PART`, tools/landmarks/build_cars.py) as a geometry for the
 * instanced crowd/vehicle material: `part` (slot per vertex; 7 = the vertex colour), `color` (the fixed colours)
 * and `rig`: still (limb 0) unless the model carries `_RIG` (characters, build_bodies.py: limb * 32 + weight * 31),
 * which becomes the limb code (`limbCode`) and the limb's joint as the pivot.
 */
export async function loadPartModel(url: string): Promise<BufferGeometry> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(await fetchBinary(url), '');
  const model = gltf.scene.getObjectByName('model');
  if (!(model instanceof Mesh)) throw new Error(`${url}: no model mesh`);
  gltf.scene.updateMatrixWorld(true);
  const g = dequantized(model.geometry as BufferGeometry).applyMatrix4(model.matrixWorld);
  const ids = g.getAttribute('_part');
  if (!ids) throw new Error(`${url}: no colour slots (_PART)`);
  const n = g.getAttribute('position').count;
  const part = new Float32Array(n);
  for (let i = 0; i < n; i++) part[i] = Math.round(ids.getX(i));
  const rig = new Float32Array(n * 3);
  const codes = g.getAttribute('_rig');
  if (codes) {
    for (let i = 0; i < n; i++) {
      const byte = Math.round(codes.getX(i));
      const limb = byte >> 5;
      rig[i * 3] = limbCode(limb, (byte & 31) / 31);
      rig[i * 3 + 1] = LIMB_PIVOT_Y[limb] ?? 0;
    }
    g.deleteAttribute('_rig');
  }
  g.deleteAttribute('_part');
  g.deleteAttribute('_surface');
  g.setAttribute('part', new BufferAttribute(part, 1));
  g.setAttribute('rig', new BufferAttribute(rig, 3));
  g.computeBoundingSphere();
  return g;
}

/**
 * A packed part model as a `PartMesh` for `MeshKit.mesh`: a rigged one (a Blender body) keeps its per-vertex rig, a
 * still one (a head) takes the rig of the style it's added with.
 */
export async function loadPartMesh(url: string, rigged: boolean): Promise<PartMesh> {
  const g = await loadPartModel(url);
  const index = g.getIndex();
  const color = g.getAttribute('color');
  const n = g.getAttribute('position').count;
  const rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    rgb[i * 3] = color.getX(i);
    rgb[i * 3 + 1] = color.getY(i);
    rgb[i * 3 + 2] = color.getZ(i);
  }
  const mesh: PartMesh = {
    position: Float32Array.from(g.getAttribute('position').array),
    normal: Float32Array.from(g.getAttribute('normal').array),
    color: rgb,
    part: Float32Array.from(g.getAttribute('part').array),
    index: index ? Uint32Array.from(index.array) : Uint32Array.from({ length: n }, (_, i) => i),
  };
  return rigged ? { ...mesh, rig: Float32Array.from(g.getAttribute('rig').array) } : mesh;
}
