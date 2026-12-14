import { describe, expect, it } from 'vitest';
import { haversineM, makeProjection } from '../../src/engine/geo/projection';

const proj = makeProjection({ lat: 35.5569, lon: 45.4431 });

describe('local projection (ADR-010)', () => {
  it('maps the origin to (0, 0) with +X east and +Z south', () => {
    expect(proj.toLocal(35.5569, 45.4431)).toEqual({ x: 0, z: 0 });
    const east = proj.toLocal(35.5569, 45.4531);
    const north = proj.toLocal(35.5669, 45.4431);
    expect(east.x).toBeGreaterThan(0);
    expect(north.z).toBeLessThan(0);
  });

  it('round-trips lat/lon ↔ local metres', () => {
    for (const [lat, lon] of [
      [35.5581, 45.4406],
      [35.589, 45.383],
      [35.62, 45.5],
    ] as const) {
      const l = proj.toLocal(lat, lon);
      const g = proj.toGeo(l.x, l.z);
      expect(g.lat).toBeCloseTo(lat, 10);
      expect(g.lon).toBeCloseTo(lon, 10);
    }
  });

  it('keeps distance error under 0.1 % within 10 km', () => {
    const o = { lat: 35.5569, lon: 45.4431 };
    for (const p of [
      { lat: 35.6469, lon: 45.4431 },
      { lat: 35.5569, lon: 45.5531 },
      { lat: 35.62, lon: 45.37 },
    ]) {
      const l = proj.toLocal(p.lat, p.lon);
      const planar = Math.hypot(l.x, l.z);
      const truth = haversineM(o, p);
      expect(Math.abs(planar - truth) / truth).toBeLessThan(0.001);
    }
  });

  it('places the Great Mosque ~250 m north-west of Sara Square', () => {
    const m = proj.toLocal(35.5581, 45.4406);
    expect(m.x).toBeLessThan(0);
    expect(m.z).toBeLessThan(0);
    expect(Math.hypot(m.x, m.z)).toBeGreaterThan(200);
    expect(Math.hypot(m.x, m.z)).toBeLessThan(300);
  });
});
