import { MeshStandardNodeMaterial } from 'three/webgpu';
import { cameraPosition, distance, float, mix, positionWorld, smoothstep, vertexColor } from 'three/tsl';
import { STREET_SURFACES } from '../../content/streetSurfaces';
import { valueNoise } from './proceduralNodes';

const LOOK = STREET_SURFACES;

/**
 * Paint for crosswalks and stop lines: the road's worn white (soft chips and large faded stretches from world-space
 * noise, no textures) drawn as slightly transparent so worn paint shows the asphalt through it.
 */
export function createJunctionMarkMaterial(): MeshStandardNodeMaterial {
  const a = LOOK.asphalt;
  const ch = a.chips;
  const p = positionWorld;
  const dist = distance(cameraPosition, p);
  const near = float(1).sub(smoothstep(30, 90, dist));
  const fade = valueNoise(p.x.div(4), p.z.div(4))
    .mul(a.markingWear)
    .add(1 - a.markingWear);
  const chipN = valueNoise(p.x.div(ch.coarse[0]), p.z.div(ch.coarse[0]))
    .mul(ch.coarseShare)
    .add(valueNoise(p.x.div(ch.fine[0]), p.z.div(ch.fine[0])).mul(1 - ch.coarseShare));
  const chipEdge = ch.threshold * a.markingWear;
  const chips = mix(float(1), smoothstep(chipEdge, chipEdge + ch.soft, chipN), near);
  const material = new MeshStandardNodeMaterial({ roughness: 0.62, metalness: 0 });
  material.name = 'junction_marks';
  material.colorNode = vertexColor().rgb.mul(mix(float(ch.dark), float(1), chips));
  material.opacityNode = mix(float(LOOK.junctions.minAlpha), float(1), fade.mul(chips));
  material.transparent = true;
  material.depthWrite = false;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -6;
  material.polygonOffsetUnits = -6;
  return material;
}
