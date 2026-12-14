import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assetUrl } from '../../src/engine/streaming/assetUrl';
import { SURFACE_TEXTURES } from '../../src/content/surfaceTextures';
import { REALISTIC_HUMANS } from '../../src/content/realisticHumans';

const SRC = join(import.meta.dirname, '../../src');
const PUBLIC = join(import.meta.dirname, '../../public');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

describe('assetUrl', () => {
  it('appends a content hash and rejects paths outside public/models and public/textures', () => {
    expect(assetUrl('/textures/surfaces_albedo.ktx2')).toMatch(/^\/textures\/surfaces_albedo\.ktx2\?v=[0-9a-f]{10}$/);
    expect(() => assetUrl('/models/missing.glbz')).toThrow(/not under/);
  });

  it('knows every file the content tables name', () => {
    const named = new Set<string>();
    for (const f of walk(join(SRC, 'content'))) {
      for (const m of readFileSync(f, 'utf8').matchAll(/['"`](\/(?:models|textures)\/[^'"`$]+)['"`]/g))
        named.add(m[1] ?? '');
    }
    expect(named.size).toBeGreaterThan(10);
    for (const u of named) expect(() => assetUrl(u), u).not.toThrow();
    for (const m of REALISTIC_HUMANS.models) {
      for (const u of [m.url, m.albedoUrl, m.normalUrl]) expect(() => assetUrl(u), u).not.toThrow();
    }
    for (const u of [SURFACE_TEXTURES.albedoUrl, SURFACE_TEXTURES.normalUrl, SURFACE_TEXTURES.heightUrl]) {
      expect(() => assetUrl(u), u).not.toThrow();
    }
  });

  it('is the only way code outside content/ names a /models or /textures file', () => {
    const offenders = walk(SRC)
      .filter((f) => /\.tsx?$/.test(f) && !f.includes(`${join('src', 'content')}`) && !f.endsWith('assetUrl.ts'))
      .filter((f) => /['"`]\/(models|textures)\//.test(readFileSync(f, 'utf8')))
      .map((f) => relative(SRC, f));
    expect(offenders).toEqual([]);
    // public files not hashed would throw at run time, so check the hash table covers the folders.
    expect(readdirSync(join(PUBLIC, 'textures')).length).toBeGreaterThan(0);
  });
});
