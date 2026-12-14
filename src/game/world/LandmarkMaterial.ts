import { DoubleSide, MeshStandardNodeMaterial, Vector3, Vector4, type Object3D } from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  clamp,
  dot,
  float,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  pow,
  reflect,
  smoothstep,
  uniform,
  vec3,
  vertexColor,
} from 'three/tsl';
import { LANDMARK_GLASS, type LandmarkOverride } from '../../content/landmarkModels';
import { NIGHT } from './nightUniforms';

/**
 * One material for every runtime landmark model (ADR-028): vertex colour, per-vertex roughness / glass / emissive
 * from the `_surface` attribute. There is no environment map, so glass fakes its reflection: the reflected view ray
 * picks a sky gradient above the horizon and the street below, blended in by fresnel — cheap enough for phones.
 *
 * Both sides are drawn: the Blender kit builds walls, bands, canopies, roofs and decals as single faces (no back),
 * so with front faces only, every such face seen from behind (a courtyard, an arcade, under a canopy) was a hole.
 * three lights a back face with its normal flipped (`normalView` × faceDirection), and shadows come from both sides
 * so a canopy shades the ground whichever way it was wound. Measured on foot (1080p High, Metal): +0.3 ms median at
 * the Citadel plaza, none in the bazaar, +0.9 ms on the gate ramp (noise ±0.5 ms).
 */
export function createLandmarkMaterial(): MeshStandardNodeMaterial {
  const g = LANDMARK_GLASS;
  const surface = attribute('_surface', 'vec3');
  const base = vertexColor().rgb;
  const view = normalize(cameraPosition.sub(positionWorld));
  const facing = clamp(dot(normalWorld, view).abs(), 0, 1);
  const fresnel = pow(float(1).sub(facing), 3);
  const r = reflect(view.negate(), normalWorld);
  const sky = mix(vec3(...g.horizon), vec3(...g.zenith), clamp(r.y.div(g.zenithAt), 0, 1));
  const reflection = mix(vec3(...g.ground), sky, smoothstep(-0.12, 0.02, r.y));
  const glass = surface.y;
  const material = new MeshStandardNodeMaterial({ metalness: 0, roughness: 0.6 });
  material.name = 'landmarks';
  material.side = DoubleSide;
  material.shadowSide = DoubleSide;
  // Landmark paving lies within 2 cm of baked roads (Shar Park SE edge): sit between roads (-2) and junctions (-6) so the
  // pavings win over a road sheet at equal depth instead of flickering against it.
  material.polygonOffset = true;
  material.polygonOffsetFactor = -4;
  material.polygonOffsetUnits = -4;
  material.colorNode = mix(base, reflection, clamp(fresnel.mul(g.grazing).add(g.base), 0, 1).mul(glass));
  material.roughnessNode = surface.x;
  // Night floodlight wash, per mesh (`setNightWash`): one shared program, the band and colour are object uniforms.
  const washColor = uniform(new Vector3()).onObjectUpdate(({ object }) => washOf(object).color);
  const washBand = uniform(new Vector4()).onObjectUpdate(({ object }) => washOf(object).band);
  const y = positionWorld.y;
  const inBand = smoothstep(washBand.x.sub(1), washBand.x, y).mul(
    float(1).sub(smoothstep(washBand.x, washBand.y, y).mul(washBand.z)),
  );
  const upright = mix(float(1), float(1).sub(normalWorld.y.abs()), washBand.w);
  const wash = washColor.mul(inBand.mul(upright).mul(NIGHT.lamps));
  material.emissiveNode = base.mul(surface.z).add(base.mul(wash));
  return material;
}

interface NightWash {
  readonly color: Vector3;
  /** fromY, toY, fall, walls. */
  readonly band: Vector4;
}

const NO_WASH: NightWash = { color: new Vector3(), band: new Vector4(0, 1, 0, 0) };

function washOf(object: Object3D | null | undefined): NightWash {
  return (object?.userData['nightWash'] as NightWash | undefined) ?? NO_WASH;
}

/** Gives a landmark mesh its night wash (or none), read by `createLandmarkMaterial` at draw time. */
export function setNightWash(object: Object3D, wash: LandmarkOverride['nightWash']): void {
  if (!wash) return;
  const value: NightWash = {
    color: new Vector3(...wash.color).multiplyScalar(wash.strength),
    band: new Vector4(wash.fromY, wash.toY, wash.fall, wash.walls),
  };
  object.userData['nightWash'] = value;
}
