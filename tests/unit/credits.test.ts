import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  COPERNICUS_ATTRIBUTION,
  CREDIT_SECTIONS,
  CreditSectionSchema,
  GAME_VERSION,
  OSM_ATTRIBUTION,
} from '../../src/content/credits';

const doc = readFileSync(new URL('../../docs/CREDITS.md', import.meta.url), 'utf8');
const entries = CREDIT_SECTIONS.flatMap((s) => s.entries);

describe('credits content', () => {
  it('lists every section once with a valid heading key', () => {
    const ids = CREDIT_SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['map', 'software', 'fonts', 'art', 'references']);
    for (const section of CREDIT_SECTIONS) expect(CreditSectionSchema.safeParse(section).success).toBe(true);
  });

  it('mentions every entry in docs/CREDITS.md', () => {
    expect(entries.length).toBeGreaterThan(20);
    for (const e of entries) expect(doc, e.name).toContain(e.name);
  });

  it('carries the OpenStreetMap and Copernicus attributions, present in the document too', () => {
    const notices = entries.flatMap((e) => (e.notice ? [e.notice] : []));
    expect(notices).toContain(OSM_ATTRIBUTION);
    expect(notices).toContain(COPERNICUS_ATTRIBUTION);
    expect(doc).toContain(OSM_ATTRIBUTION);
    expect(doc).toContain(COPERNICUS_ATTRIBUTION);
    const osm = entries.find((e) => e.name === 'OpenStreetMap contributors');
    expect(osm?.url).toBe('https://www.openstreetmap.org/copyright');
    expect(osm?.license).toContain('ODbL');
  });

  it('only links over https', () => {
    for (const e of entries) if (e.url) expect(e.url.startsWith('https://')).toBe(true);
  });

  it('has a semantic version', () => {
    expect(GAME_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
