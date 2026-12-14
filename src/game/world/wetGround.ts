import { cameraPosition, clamp, dot, float, mix, normalize, positionWorld, pow, smoothstep, vec3 } from 'three/tsl';
import { WEATHER } from '../../content/weather';
import { SKY } from './nightUniforms';
import { valueNoise, type FloatNode, type Vec3Node } from './proceduralNodes';
import { WEATHER_UNIFORMS } from './weatherUniforms';

/**
 * Rain on the ground: darker, glossier surfaces while wet, and standing water in the low spots (world-space noise)
 * that mirrors the sky by fresnel. Returns the wet colour and roughness for a dry `color` / `roughness`.
 */
export function wetGround(color: Vec3Node, roughness: FloatNode): { color: Vec3Node; roughness: FloatNode } {
  const w = WEATHER.wet;
  const wet = WEATHER_UNIFORMS.wet;
  const p = positionWorld;
  const pool = valueNoise(p.x.div(w.puddleScale), p.z.div(w.puddleScale))
    .mul(0.7)
    .add(valueNoise(p.x.div(w.puddleScale * 0.31), p.z.div(w.puddleScale * 0.31)).mul(0.3));
  // Puddles grow as the street soaks: the threshold falls with wetness.
  const puddle = smoothstep(
    float(w.puddleThreshold).add(float(1).sub(wet).mul(0.3)),
    float(w.puddleThreshold + 0.08),
    pool,
  ).mul(wet);
  const view = normalize(cameraPosition.sub(p));
  const fresnel = pow(float(1).sub(clamp(dot(view, vec3(0, 1, 0)), 0, 1)), 4);
  const darkened = color.mul(mix(float(1), float(w.darkenGround), wet));
  const reflected = mix(darkened, SKY.horizon, fresnel.mul(w.reflection).mul(puddle));
  return {
    color: reflected,
    roughness: mix(mix(roughness, float(w.roughness), wet), float(w.puddleRoughness), puddle),
  };
}
