import { describe, expect, it } from 'vitest';
import {
  TRAFFIC_MODEL_DIMENSIONS,
  TRAFFIC_MODEL_IDS,
  TRAFFIC_TYRE_COLOR,
  TRAFFIC_WHEEL_COLORS,
  createTrafficVehicleGeometry,
} from '../../src/game/factories/createTrafficVehicleGeometry';

const MAX_VERTICES = 2500;

const isWheelColor = (r: number, g: number, b: number): boolean =>
  TRAFFIC_WHEEL_COLORS.some((c) => Math.abs(c[0] - r) + Math.abs(c[1] - g) + Math.abs(c[2] - b) < 1e-4);

describe('traffic vehicle geometry', () => {
  it.each(TRAFFIC_MODEL_IDS)('%s matches its dimensions and budget', (id) => {
    const g = createTrafficVehicleGeometry(id);
    const d = TRAFFIC_MODEL_DIMENSIONS[id];
    const box = g.boundingBox;
    if (!box) throw new Error('no bounding box');
    expect(box.max.z - box.min.z).toBeGreaterThan(d.length * 0.95);
    expect(box.max.z - box.min.z).toBeLessThan(d.length * 1.05);
    expect(box.max.x - box.min.x).toBeGreaterThan(d.width * 0.95);
    expect(box.max.x - box.min.x).toBeLessThan(d.width * 1.05 + 0.25);
    expect(Math.abs(box.min.y)).toBeLessThan(0.01);
    expect(box.max.y).toBeGreaterThan(d.height * 0.9);
    expect(box.max.y).toBeLessThan(d.height * 1.15);
    expect(g.getAttribute('position').count).toBeLessThanOrEqual(MAX_VERTICES);
  });

  it.each(TRAFFIC_MODEL_IDS)('%s has visible tyres outside the lower body inner wall', (id) => {
    const g = createTrafficVehicleGeometry(id);
    const hw = TRAFFIC_MODEL_DIMENSIONS[id].width / 2;
    const pos = g.getAttribute('position');
    const col = g.getAttribute('color');
    const part = g.getAttribute('part');
    let outer = 0;
    let lowest = Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (part.getX(i) !== 7 || Math.abs(col.getX(i) - TRAFFIC_TYRE_COLOR[0]) > 1e-4) continue;
      if (Math.abs(pos.getX(i)) > hw - 0.15) outer++;
      lowest = Math.min(lowest, pos.getY(i));
    }
    expect(outer).toBeGreaterThan(40);
    expect(Math.abs(lowest)).toBeLessThan(0.01);
  });

  it.each(TRAFFIC_MODEL_IDS)('%s has finite unit normals and outward side faces', (id) => {
    const g = createTrafficVehicleGeometry(id);
    const hw = TRAFFIC_MODEL_DIMENSIONS[id].width / 2;
    const pos = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const part = g.getAttribute('part');
    let sides = 0;
    for (let i = 0; i < pos.count; i++) {
      const l = Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
      expect(Number.isFinite(l)).toBe(true);
      expect(l).toBeCloseTo(1, 4);
      if (part.getX(i) === 2 && Math.abs(pos.getX(i)) > hw - 0.01 && Math.abs(nrm.getX(i)) > 0.99) {
        sides++;
        expect(nrm.getX(i) * pos.getX(i)).toBeGreaterThan(0);
      }
    }
    expect(sides).toBeGreaterThan(16);
  });

  it.each(TRAFFIC_MODEL_IDS)(
    '%s triangle winding agrees with the stored normals (wheel cylinders excluded: shared kit winding)',
    (id) => {
      const g = createTrafficVehicleGeometry(id);
      const idx = g.getIndex();
      const pos = g.getAttribute('position');
      const nrm = g.getAttribute('normal');
      const col = g.getAttribute('color');
      const part = g.getAttribute('part');
      if (!idx) throw new Error('indexed geometry expected');
      let checked = 0;
      for (let t = 0; t < idx.count; t += 3) {
        const a = idx.getX(t);
        const b = idx.getX(t + 1);
        const c = idx.getX(t + 2);
        if (part.getX(a) === 7 && isWheelColor(col.getX(a), col.getY(a), col.getZ(a))) continue;
        const ux = pos.getX(b) - pos.getX(a);
        const uy = pos.getY(b) - pos.getY(a);
        const uz = pos.getZ(b) - pos.getZ(a);
        const vx = pos.getX(c) - pos.getX(a);
        const vy = pos.getY(c) - pos.getY(a);
        const vz = pos.getZ(c) - pos.getZ(a);
        const cx = uy * vz - uz * vy;
        const cy = uz * vx - ux * vz;
        const cz = ux * vy - uy * vx;
        if (Math.hypot(cx, cy, cz) < 1e-9) continue;
        checked++;
        expect(cx * nrm.getX(a) + cy * nrm.getY(a) + cz * nrm.getZ(a)).toBeGreaterThan(0);
      }
      expect(checked).toBeGreaterThan(100);
    },
  );

  it('taxi sign is optional on the sedan', () => {
    const plain = createTrafficVehicleGeometry('sedan', { taxi: false });
    const taxi = createTrafficVehicleGeometry('sedan', { taxi: true });
    expect(taxi.getAttribute('position').count).toBeGreaterThan(plain.getAttribute('position').count);
    expect(taxi.boundingBox?.max.y).toBeGreaterThan(plain.boundingBox?.max.y ?? 0);
  });
});
