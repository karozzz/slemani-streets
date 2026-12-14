import { describe, expect, it } from 'vitest';
import type { BufferAttribute, BufferGeometry } from 'three/webgpu';
import { existsSync } from 'node:fs';
import {
  GRAND_MILLENNIUM,
  LANDMARK_OVERRIDES,
  LANDMARK_TIERS,
  LandmarkAssetSchema,
  nearUrl,
  SLEMANI_LANDMARK_OVERRIDES,
  SARAY,
} from '../../src/content/landmarkModels';
import { createGrandMillenniumLandmark } from '../../src/game/factories/createGrandMillenniumLandmark';
import { createSarayLandmark } from '../../src/game/factories/createSarayLandmark';
import { distanceToPolygonEdge, orientedFrame, pointInPolygon } from '../../src/game/world/LandmarkFootprint';

function entry(id: string) {
  const e = SLEMANI_LANDMARK_OVERRIDES.find((o) => o.id === id);
  if (!e) throw new Error(`missing ${id}`);
  return e;
}

function checkGeometry(g: BufferGeometry): void {
  const pos = g.getAttribute('position') as BufferAttribute;
  const nrm = g.getAttribute('normal') as BufferAttribute;
  const index = g.getIndex();
  expect(index).not.toBeNull();
  let maxIndex = 0;
  for (let i = 0; i < (index?.count ?? 0); i++) maxIndex = Math.max(maxIndex, index?.getX(i) ?? 0);
  expect(maxIndex).toBeLessThan(pos.count);
  let finite = true;
  let worstNormal = 0;
  for (let i = 0; i < pos.count; i++) {
    finite &&= Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i));
    worstNormal = Math.max(worstNormal, Math.abs(Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i)) - 1));
  }
  expect(finite).toBe(true);
  expect(worstNormal).toBeLessThan(1e-4);
  expect(g.getAttribute('color')).toBeDefined();
  expect(g.getAttribute('_surface')).toBeDefined();
}

describe('runtime landmark models', () => {
  it('Grand Millennium: 150 m to the spire, standing on its footprint, one modest mesh', () => {
    const e = entry('grand_millennium');
    const rect = orientedFrame(e.footprint);
    const m = createGrandMillenniumLandmark(GRAND_MILLENNIUM, rect, e.groundY);
    checkGeometry(m.geometry);
    const box = m.geometry.boundingBox;
    expect(box).not.toBeNull();
    expect((box?.max.y ?? 0) - e.groundY).toBeCloseTo(GRAND_MILLENNIUM.height, 3);
    expect((box?.min.y ?? 0) - e.groundY).toBeLessThan(0);
    // Everything above the podium stays within the mapped footprint (+ the crown rib depth).
    const pos = m.geometry.getAttribute('position') as BufferAttribute;
    let overhang = 0;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) - e.groundY < GRAND_MILLENNIUM.podiumHeight + 1) continue;
      const x = pos.getX(i);
      const z = pos.getZ(i);
      if (!pointInPolygon(x, z, e.footprint)) overhang = Math.max(overhang, distanceToPolygonEdge(x, z, e.footprint));
    }
    expect(overhang).toBeLessThan(e.margin);
    const tris = (m.geometry.getIndex()?.count ?? 0) / 3;
    expect(tris).toBeGreaterThan(5000);
    expect(tris).toBeLessThan(40000);
    expect(m.collider.indices.length % 3).toBe(0);
    expect(m.collider.vertices.length).toBeGreaterThan(0);
  });

  it('Saray: two storeys + parapet on its outline, courtyards open', () => {
    const e = entry('saray');
    const m = createSarayLandmark(SARAY, e.footprint, e.holes, orientedFrame(e.footprint), e.groundY);
    checkGeometry(m.geometry);
    const box = m.geometry.boundingBox;
    const top = SARAY.floors * SARAY.floorHeight + SARAY.parapet;
    expect((box?.max.y ?? 0) - e.groundY).toBeGreaterThan(top - 0.01);
    expect((box?.max.y ?? 0) - e.groundY).toBeLessThan(top + 0.3);
    const pos = m.geometry.getAttribute('position') as BufferAttribute;
    // Nothing above the courtyard paving inside a courtyard except walls on its edge.
    let intrusion = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      for (const h of e.holes) {
        if (pointInPolygon(x, z, h) && pos.getY(i) - e.groundY > 0.5) {
          intrusion = Math.max(intrusion, distanceToPolygonEdge(x, z, h));
        }
      }
    }
    expect(intrusion).toBeLessThan(SARAY.arcadeDepth + 0.6);
  });
});

describe('Erbil landmark assets', () => {
  it('each tier draws its lightest allowed variant up close', () => {
    const asset = { url: '/models/a.glbz', lowUrl: '/models/a_low.glbz' };
    const spec = LandmarkAssetSchema.parse({ ...asset, heading: 0 });
    expect(nearUrl(LANDMARK_TIERS.high, spec)).toBe(asset.url);
    expect(nearUrl({ ...LANDMARK_TIERS.low, low: false }, spec)).toBe(asset.url);
    expect(nearUrl(LANDMARK_TIERS.low, spec)).toBe(asset.lowUrl);
    expect(nearUrl(LANDMARK_TIERS.low, { ...spec, lowUrl: undefined })).toBe(asset.url);
  });

  it('every asset, distance LOD and low variant is packed under public/models', () => {
    for (const o of LANDMARK_OVERRIDES) {
      for (const url of [o.asset?.url, o.asset?.lodUrl, o.asset?.lowUrl]) {
        if (url) expect(existsSync(`public${url}`), url).toBe(true);
      }
    }
  });
});
