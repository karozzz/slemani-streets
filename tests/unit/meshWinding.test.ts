import { describe, expect, it } from 'vitest';
import type { BufferGeometry } from 'three/webgpu';
import { OUTFITS } from '../../src/content/pedestrians';
import { createPedestrianGeometry } from '../../src/game/factories/createPedestrianGeometry';
import { createPedestrianLowGeometry } from '../../src/game/factories/createPedestrianLowGeometry';
import { ANIMAL_IDS, createAnimalGeometry } from '../../src/game/factories/createAnimalGeometry';
import { createStoolGeometry } from '../../src/game/factories/createStoolGeometry';

/** Share of triangles whose winding (counter-clockwise front face) agrees with their stored vertex normals. */
function windingAgreement(g: BufferGeometry): number {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const index = g.getIndex();
  const count = index ? index.count : pos.count;
  const at = (k: number): number => (index ? index.getX(k) : k);
  let agree = 0;
  let total = 0;
  for (let k = 0; k + 2 < count; k += 3) {
    const [a, b, c] = [at(k), at(k + 1), at(k + 2)];
    const ux = pos.getX(b) - pos.getX(a);
    const uy = pos.getY(b) - pos.getY(a);
    const uz = pos.getZ(b) - pos.getZ(a);
    const vx = pos.getX(c) - pos.getX(a);
    const vy = pos.getY(c) - pos.getY(a);
    const vz = pos.getZ(c) - pos.getZ(a);
    const fx = uy * vz - uz * vy;
    const fy = uz * vx - ux * vz;
    const fz = ux * vy - uy * vx;
    if (Math.hypot(fx, fy, fz) < 1e-12) continue;
    const nx = nor.getX(a) + nor.getX(b) + nor.getX(c);
    const ny = nor.getY(a) + nor.getY(b) + nor.getY(c);
    const nz = nor.getZ(a) + nor.getZ(b) + nor.getZ(c);
    total++;
    if (fx * nx + fy * ny + fz * nz > 0) agree++;
  }
  return total ? agree / total : 1;
}

describe('pedestrian mesh winding', () => {
  // Inward-wound lofts were lit from the inside (DoubleSide flips the normal): clothes and hair washed out to tan.
  for (const outfit of OUTFITS) {
    it(`${outfit.id}: front faces point the way the normals do (high and low LOD)`, () => {
      expect(windingAgreement(createPedestrianGeometry(outfit.id))).toBeGreaterThan(0.97);
      expect(windingAgreement(createPedestrianLowGeometry(outfit.id))).toBeGreaterThan(0.97);
    });
  }

  it('animals and street stools are wound outward too (tubes)', () => {
    for (const id of ANIMAL_IDS) expect(windingAgreement(createAnimalGeometry(id))).toBeGreaterThan(0.97);
    expect(windingAgreement(createStoolGeometry())).toBeGreaterThan(0.97);
  });
});

describe('closed crowns', () => {
  // An open ring at the top of the hair shell showed a skin spot on every head, the hijab included.
  it('hair and hijab cover the very top of the head', async () => {
    const { createPedestrianGeometry: build } = await import('../../src/game/factories/createPedestrianGeometry');
    for (const [outfit, hair] of [
      ['m_modern_casual', 'short'],
      ['m_modern_casual', 'buzz'],
      ['f_modern', 'long'],
      ['f_modern', 'bob'],
      ['f_modern', 'ponytail'],
      ['f_modern_hijab', undefined],
      ['f_abaya', undefined],
    ] as const) {
      const g = build(outfit, hair ? { hair } : {});
      const pos = g.getAttribute('position');
      const color = g.getAttribute('part') ?? g.getAttribute('color');
      // Highest vertex over the axis (|x|, |z| < 2 mm) belongs to something above the skull top, i.e. a closed cap.
      let top = -1;
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(pos.getX(i)) < 0.002 && Math.abs(pos.getZ(i)) < 0.002) top = Math.max(top, pos.getY(i));
      }
      expect(color).toBeDefined();
      expect(top, `${outfit} ${hair ?? ''}`).toBeGreaterThan(1.745);
    }
  });
});
