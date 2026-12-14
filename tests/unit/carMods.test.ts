import { describe, expect, it } from 'vitest';
import { Mesh, MeshStandardMaterial } from 'three/webgpu';
import { vehicleClass } from '../../src/content/vehicles';
import { STOCK_MODS, WORKSHOP, WorkshopSchema, type CarMods } from '../../src/content/workshop';
import { createVehicleMesh } from '../../src/game/factories/createVehicleMesh';
import { CarSliceSchema } from '../../src/game/features/modules/carCondition';
import { modShelf, modsQuote } from '../../src/game/features/workshopRules';

const FITTED: CarMods = { ...STOCK_MODS, plate: 2 };

describe('car customisation (workshop extras)', () => {
  it('charges only the extras that change, and refuses ones above the level or off the shelf', () => {
    expect(modsQuote(FITTED, FITTED, 1)).toEqual({ price: 0, changed: false, locked: false });
    expect(modsQuote(FITTED, { ...FITTED, rim: 'steel', tint: 'light' }, 1)).toEqual({
      price: 6500,
      changed: true,
      locked: false,
    });
    expect(modsQuote(FITTED, { ...FITTED, rim: 'mesh' }, 3).locked).toBe(true);
    expect(modsQuote(FITTED, { ...FITTED, rim: 'mesh' }, 4)).toEqual({ price: 15000, changed: true, locked: false });
    expect(modsQuote(FITTED, { ...FITTED, plate: 3 }, 9).locked).toBe(true);
    expect(modShelf('tint', 1).map((o) => [o.id, o.locked])).toEqual([
      ['none', false],
      ['light', false],
      ['dark', true],
    ]);
  });

  it('rejects a shelf with an extra listed twice or a plate outside the atlas', () => {
    const twice = { ...WORKSHOP, mods: { ...WORKSHOP.mods, tint: [...WORKSHOP.mods.tint, WORKSHOP.mods.tint[0]] } };
    expect(WorkshopSchema.safeParse(twice).success).toBe(false);
    const far = { ...WORKSHOP, mods: { ...WORKSHOP.mods, plate: [{ id: 99, level: 1, price: 1 }] } };
    expect(WorkshopSchema.safeParse(far).success).toBe(false);
  });

  it('reads an old car slice without extras (migration) and round-trips one with them', () => {
    const old = CarSliceSchema.parse({ condition: 80, patched: true, livery: 'navy' });
    expect(old).toEqual({ condition: 80, patched: true, livery: 'navy', mods: {} });
    const slice = { ...old, mods: { saray_sedan: { rim: 'three', finish: 'body', tint: 'dark', plate: 8 } } };
    expect(CarSliceSchema.parse(JSON.parse(JSON.stringify(slice)))).toEqual(slice);
    expect(CarSliceSchema.safeParse({ ...old, mods: { saray_sedan: { ...STOCK_MODS, rim: 'gold' } } }).success).toBe(
      false,
    );
  });

  it('builds the chosen tint and rim finish into the car', () => {
    const cls = vehicleClass('saray_sedan');
    const livery = cls.liveries[0];
    if (!livery) throw new Error('no livery');
    const glassOf = (mods: CarMods): MeshStandardMaterial =>
      (createVehicleMesh(cls, livery, mods).body.getObjectByName('sideWindows') as Mesh)
        .material as MeshStandardMaterial;
    expect(glassOf({ ...STOCK_MODS, tint: 'dark' }).opacity).toBeGreaterThan(glassOf(STOCK_MODS).opacity);
    const wheel = createVehicleMesh(cls, livery, { ...STOCK_MODS, finish: 'chrome', rim: 'steel' }).wheels[0];
    const faces = wheel?.spin.children.map((c) => ((c as Mesh).material as MeshStandardMaterial).metalness);
    expect(faces).toContain(1);
  });

  it('gives a traffic-body car (SUV) a real plate and darker glass when tinted', () => {
    const cls = vehicleClass('zagros_suv');
    const livery = cls.liveries[0];
    if (!livery) throw new Error('no livery');
    const blue = (mods: CarMods): number => {
      const shell = createVehicleMesh(cls, livery, mods).body.getObjectByName('shell') as Mesh;
      const c = shell.geometry.getAttribute('color');
      let sum = 0;
      for (let i = 0; i < c.count; i++) sum += c.getZ(i);
      return sum;
    };
    expect(blue({ ...STOCK_MODS, tint: 'dark' })).toBeLessThan(blue(STOCK_MODS));
    expect(createVehicleMesh(cls, livery, STOCK_MODS).body.getObjectByName('plates')).toBeInstanceOf(Mesh);
  });
});
