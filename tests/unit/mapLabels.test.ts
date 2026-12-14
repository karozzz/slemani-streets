import { describe, expect, it } from 'vitest';
import { labelText } from '../../src/content/mapLabelData';
import { makeProjection } from '../../src/engine/geo/projection';
import { buildLabels } from '../../tools/city/14-labels';

const proj = makeProjection({ lat: 35.5569, lon: 45.4431 });
const bounds = { minX: -5000, minZ: -5000, maxX: 5000, maxZ: 5000 };
const line = (lat: number, lon: number, n: number) =>
  Array.from({ length: n }, (_, i) => ({ lat, lon: lon + i * 0.001 }));

describe('map labels from OSM', () => {
  it('keeps one label per street at its longest way, Sorani first, ranked by road class', () => {
    const labels = buildLabels(
      [
        { type: 'way', tags: { highway: 'tertiary', name: 'شەقامی سالم' }, geometry: line(35.556, 45.44, 2) },
        {
          type: 'way',
          tags: { highway: 'primary', name: 'شەقامی سالم', 'name:en': 'Salim Street' },
          geometry: line(35.557, 45.44, 9),
        },
        { type: 'way', tags: { highway: 'secondary', name: '119-2' }, geometry: line(35.55, 45.44, 3) },
        { type: 'node', tags: { place: 'neighbourhood', name: 'نەورۆز ٣٢٠' }, lat: 35.56, lon: 45.45 },
        { type: 'node', tags: { place: 'neighbourhood', name: 'مامۆستایان٢ -' }, lat: 35.565, lon: 45.45 },
        { type: 'node', tags: { place: 'suburb', name: 'Far Away' }, lat: 36.5, lon: 45.45 },
      ],
      proj,
      bounds,
    );
    const street = labels.find((l) => l.kind === 'street');
    expect(labels.filter((l) => l.kind === 'street')).toHaveLength(1);
    expect(street).toMatchObject({ rank: 2, text: { ckb: 'شەقامی سالم', en: 'Salim Street' } });
    expect(street?.z).toBe(Math.round(proj.toLocal(35.557, 45.444).z));
    expect(labels.filter((l) => l.kind === 'district').map((l) => l.text.ckb)).toEqual(['نەورۆز', 'مامۆستایان']);
    expect(labels).toHaveLength(3);
  });

  it('shows Sorani by default and falls back to it for missing translations', () => {
    const label = { kind: 'street' as const, rank: 2, text: { ckb: 'شەقامی سالم', en: 'Salim Street' }, x: 0, z: 0 };
    expect(labelText(label, 'ckb')).toBe('شەقامی سالم');
    expect(labelText(label, 'en')).toBe('Salim Street');
    expect(labelText(label, 'ar')).toBe('شەقامی سالم');
  });
});
