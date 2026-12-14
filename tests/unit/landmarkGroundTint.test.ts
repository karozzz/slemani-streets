import { describe, expect, it } from 'vitest';
import { Box3, Vector3 } from 'three/webgpu';
import { LANDMARK_GROUND, type TerrainShade } from '../../src/engine/render/TerrainMesh';
import { tintGround, type GroundTint } from '../../src/game/world/LandmarkOverrides';

const square: [number, number][] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];
const tint: GroundTint = {
  outline: square,
  margin: 1,
  color: [0.4, 0.3, 0.2],
  bounds: new Box3(new Vector3(-1, 0, -1), new Vector3(11, 0, 11)),
};
const grass = (): TerrainShade => ({ r: 0.1, g: 0.5, b: 0.1, weeds: 1, veg: 1, paved: 0, farm: 0, water: 0 });

describe('landmark ground tint', () => {
  it('turns ground inside the area (and its margin) into bare earth of its colour, marked as landmark ground', () => {
    const out = grass();
    expect(tintGround([tint], 10.5, 5, 0.5, out)).toBe(true);
    expect(out).toEqual({ r: 0.4, g: 0.3, b: 0.2, weeds: LANDMARK_GROUND, veg: 0, paved: 0, farm: 0, water: 0 });
  });

  it('varies the tone with the patch noise by ±10 %', () => {
    const out = grass();
    tintGround([tint], 5, 5, 1, out);
    expect(out.r).toBeCloseTo(0.44);
  });

  it('leaves ground outside untouched', () => {
    const out = grass();
    expect(tintGround([tint], 12, 5, 0.5, out)).toBe(false);
    expect(out).toEqual(grass());
  });
});
