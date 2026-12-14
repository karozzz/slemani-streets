import { Matrix4, Mesh, Vector3, type BufferGeometry } from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { LandmarkAssetSpec } from '../../content/landmarkModels';
import { fetchBinary } from '../../engine/streaming/fetchBinary';
import { assetUrl } from '../../engine/streaming/assetUrl';
import type { LandmarkCollider } from '../factories/createGrandMillenniumLandmark';
import { headingYaw } from './LandmarkFootprint';

export interface LandmarkAsset {
  readonly geometry: BufferGeometry;
  /** Places the geometry in the world (also undoes the file's position quantization). */
  readonly matrix: Matrix4;
  readonly collider: LandmarkCollider;
}

async function parseLandmark(url: string, heading: number, x: number, groundY: number, z: number) {
  const gltf = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(await fetchBinary(assetUrl(url)), '');
  gltf.scene.updateMatrixWorld(true);
  const model = gltf.scene.getObjectByName('model');
  if (!(model instanceof Mesh)) throw new Error(`${url}: no model mesh`);
  const place = new Matrix4().makeRotationY(headingYaw(heading)).setPosition(x, groundY, z);
  return {
    scene: gltf.scene,
    place,
    geometry: model.geometry as BufferGeometry,
    matrix: new Matrix4().multiplyMatrices(place, model.matrixWorld),
  };
}

/**
 * Loads a hand-made landmark (ADR-037): the `model` mesh for LandmarkMaterial and the `collider` mesh, stood on
 * (`x`, `groundY`, `z`) with its front turned to the asset's heading.
 */
export async function loadLandmarkAsset(
  spec: LandmarkAssetSpec,
  x: number,
  groundY: number,
  z: number,
): Promise<LandmarkAsset> {
  const { scene, place, geometry, matrix } = await parseLandmark(spec.url, spec.heading, x, groundY, z);
  const shell = scene.getObjectByName('collider');
  const index = shell instanceof Mesh ? shell.geometry.getIndex() : null;
  if (!(shell instanceof Mesh) || !index) throw new Error(`${spec.url}: no collider mesh`);
  const toWorld = new Matrix4().multiplyMatrices(place, shell.matrixWorld);
  const pos = shell.geometry.getAttribute('position');
  const vertices = new Float32Array(pos.count * 3);
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(toWorld);
    vertices[i * 3] = v.x;
    vertices[i * 3 + 1] = v.y;
    vertices[i * 3 + 2] = v.z;
  }
  return { geometry, matrix, collider: { vertices, indices: Uint32Array.from(index.array) } };
}

/** Loads a landmark's distance LOD (ADR-041): its `model` mesh only, placed like the full asset. */
export async function loadLandmarkLod(
  spec: LandmarkAssetSpec & { readonly lodUrl: string },
  x: number,
  groundY: number,
  z: number,
): Promise<Pick<LandmarkAsset, 'geometry' | 'matrix'>> {
  const { geometry, matrix } = await parseLandmark(spec.lodUrl, spec.heading, x, groundY, z);
  return { geometry, matrix };
}
