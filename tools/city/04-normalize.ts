import { readFile } from 'node:fs/promises';
import { makeProjection } from '../../src/engine/geo/projection.ts';
import { GroundClass } from '../../src/engine/streaming/ChunkFormat.ts';
import type { StreetName } from '../../src/engine/streaming/MapFormat.ts';
import { NAMED_ROAD_WIDTH_M, ORIGIN, PATHS, ROAD_WIDTH_M } from './00-config.ts';
import type { Geometry, Position } from './lib/wkb.ts';

/** Step 04 — Overture rows → typed features in local metres (+X east, +Z south). */

export type XZ = [number, number];

export interface Names {
  readonly primary: string | null;
  readonly all: string[];
  readonly ckb: string | null;
  readonly en: string | null;
}

export interface Road {
  readonly id: string;
  readonly cls: string;
  readonly subclass: string | null;
  readonly width: number;
  readonly names: Names;
  readonly bridge: boolean;
  readonly tunnel: boolean;
  /** Cars may only drive along the points (1), against them (-1), or both ways (0). */
  readonly oneway: -1 | 0 | 1;
  readonly points: XZ[];
}

export interface Building {
  readonly id: string;
  readonly rings: XZ[][];
  readonly height: number | null;
  readonly floors: number | null;
  readonly names: Names;
  readonly source: string;
  readonly cls: string | null;
}

export interface Area {
  readonly id: string;
  readonly layer: 'land_use' | 'land' | 'water';
  readonly cls: string;
  readonly ground: GroundClass | null;
  readonly names: Names;
  readonly rings: XZ[][];
}

export interface WaterLine {
  readonly id: string;
  readonly cls: string;
  readonly width: number;
  readonly points: XZ[];
}

export interface Poi {
  readonly id: string;
  readonly layer: 'places' | 'infrastructure';
  readonly category: string;
  readonly names: Names;
  readonly x: number;
  readonly z: number;
}

export interface Features {
  readonly release: string;
  readonly roads: Road[];
  readonly buildings: Building[];
  readonly areas: Area[];
  readonly waterLines: WaterLine[];
  readonly pois: Poi[];
}

interface RawFile {
  release: string;
  rows: Array<{ id: string; geometry: Geometry; props: Record<string, unknown> }>;
}

const proj = makeProjection(ORIGIN);
const toXZ = (p: Position): XZ => {
  const l = proj.toLocal(p[1], p[0]);
  return [l.x, l.z];
};

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Overture `names.common` (map<lang, string>) as [lang, name] pairs; parquet maps may arrive as entries. */
function commonEntries(common: unknown): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  if (Array.isArray(common)) {
    for (const e of common) {
      if (e && typeof e === 'object') {
        const r = e as Record<string, unknown>;
        const k = str(r['key']);
        const val = str(r['value']);
        if (k && val) entries.push([k, val]);
      }
    }
  } else if (common && typeof common === 'object') {
    const kv = (common as Record<string, unknown>)['key_value'];
    if (Array.isArray(kv)) return commonEntries(kv);
    for (const [k, val] of Object.entries(common)) {
      const s = str(val);
      if (s) entries.push([k, s]);
    }
  }
  return entries;
}

/** Overture `names` = { primary, common: map<lang, string>, rules: [...] }. */
export function parseNames(v: unknown): Names {
  const all: string[] = [];
  let primary: string | null = null;
  let ckb: string | null = null;
  let en: string | null = null;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    primary = str(o['primary']);
    if (primary) all.push(primary);
    for (const [k, val] of commonEntries(o['common'])) {
      all.push(val);
      if (k === 'ckb') ckb = val;
      if (k === 'en') en = val;
    }
    const rules = o['rules'];
    if (Array.isArray(rules)) {
      for (const r of rules) {
        const val = r && typeof r === 'object' ? str((r as Record<string, unknown>)['value']) : null;
        if (val) all.push(val);
      }
    }
  }
  return { primary, all: Array.from(new Set(all)), ckb, en };
}

/** Letters Sorani writes and Arabic doesn't: an untagged Arabic-script name with one is Kurdish. */
const SORANI_LETTER = /[ڕڵۆێەڤپچژگ]/;
const ARABIC_SCRIPT = /[\u0600-\u06ff]/;
const LATIN = /[a-z]/i;
const STREET_NUMBER = /^[\d\s/-]+$/;

/**
 * Street name per HUD language from Overture `names`: language-tagged `common` names, then tagged rules (`common`
 * variant first), then the untagged primary by script. ponytail: an untagged Arabic-script name without Sorani
 * letters counts as Arabic; add a word list if Sorani names without those letters show up as Arabic.
 */
export function streetNameOf(v: unknown): StreetName | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const tagged = new Map<string, string>();
  const rules = Array.isArray(o['rules']) ? (o['rules'] as unknown[]) : [];
  for (const variant of ['common', null]) {
    for (const r of rules) {
      if (!r || typeof r !== 'object') continue;
      const rule = r as Record<string, unknown>;
      const lang = str(rule['language']);
      const val = str(rule['value']);
      if (lang && val && !tagged.has(lang) && (variant === null || rule['variant'] === variant)) tagged.set(lang, val);
    }
  }
  for (const [k, val] of commonEntries(o['common'])) tagged.set(k, val);
  const primary = str(o['primary']);
  const ku = tagged.get('ku');
  const ckb =
    tagged.get('ckb') ??
    (ku && ARABIC_SCRIPT.test(ku) ? ku : undefined) ??
    (primary && SORANI_LETTER.test(primary) ? primary : undefined);
  const ar =
    tagged.get('ar') ?? (primary && ARABIC_SCRIPT.test(primary) && !SORANI_LETTER.test(primary) ? primary : undefined);
  const en = tagged.get('en') ?? (primary && LATIN.test(primary) ? primary : undefined);
  const name: StreetName = {
    ...(ckb ? { ckb } : {}),
    ...(en ? { en } : {}),
    ...(ar ? { ar } : {}),
  };
  if (Object.keys(name).length > 0) return name;
  return primary && STREET_NUMBER.test(primary) ? { number: primary.trim() } : null;
}

/** Named road centrelines (local metres) from the cached Overture segments, for the map's street names. */
export async function loadStreetNames(): Promise<Array<{ name: StreetName; points: XZ[] }>> {
  const seg = await load('segments');
  const out: Array<{ name: StreetName; points: XZ[] }> = [];
  for (const r of seg.rows) {
    if (r.props['subtype'] !== 'road') continue;
    const name = streetNameOf(r.props['names']);
    if (!name) continue;
    for (const line of lines(r.geometry)) if (line.length >= 2) out.push({ name, points: line.map(toXZ) });
  }
  return out;
}

function flagsContain(v: unknown, flag: string): boolean {
  if (!Array.isArray(v)) return false;
  return v.some((r) => {
    if (!r || typeof r !== 'object') return false;
    const values = (r as Record<string, unknown>)['values'];
    return Array.isArray(values) && values.includes(flag);
  });
}

export function roadWidth(cls: string, subclass: string | null, names: Names, widthRules: unknown): number {
  if (Array.isArray(widthRules)) {
    for (const r of widthRules) {
      const w = r && typeof r === 'object' ? num((r as Record<string, unknown>)['value']) : null;
      if (w !== null && w > 1 && w < 60) return w;
    }
  }
  for (const n of names.all) {
    for (const o of NAMED_ROAD_WIDTH_M) if (o.match.test(n)) return o.width;
  }
  if (subclass === 'sidewalk' || subclass === 'crosswalk') return ROAD_WIDTH_M[subclass] ?? 2;
  if (subclass === 'link') return Math.min(8, ROAD_WIDTH_M[cls] ?? 6);
  if (subclass === 'driveway' || subclass === 'parking_aisle' || subclass === 'alley') return 4;
  return ROAD_WIDTH_M[cls] ?? ROAD_WIDTH_M['unknown'] ?? 5;
}

const GROUND_BY_CLASS: Record<string, GroundClass> = {
  park: GroundClass.grass,
  grass: GroundClass.grass,
  garden: GroundClass.grass,
  village_green: GroundClass.grass,
  recreation_ground: GroundClass.grass,
  playground: GroundClass.grass,
  pitch: GroundClass.grass,
  golf_course: GroundClass.grass,
  cemetery: GroundClass.grass,
  grave_yard: GroundClass.grass,
  meadow: GroundClass.grass,
  grassland: GroundClass.grass,
  shrub: GroundClass.grass,
  scrub: GroundClass.grass,
  forest: GroundClass.trees,
  wood: GroundClass.trees,
  orchard: GroundClass.trees,
  vineyard: GroundClass.farmland,
  farmland: GroundClass.farmland,
  farmyard: GroundClass.farmland,
  allotments: GroundClass.farmland,
  plant_nursery: GroundClass.farmland,
  sand: GroundClass.sand,
  beach: GroundClass.sand,
  bare_rock: GroundClass.bare,
  pedestrian: GroundClass.paved,
  plaza: GroundClass.paved,
  parking: GroundClass.paved,
  square: GroundClass.paved,
  marketplace: GroundClass.paved,
};

function polygons(g: Geometry): Position[][][] {
  if (g.type === 'Polygon') return [g.coordinates];
  if (g.type === 'MultiPolygon') return g.coordinates;
  return [];
}

function lines(g: Geometry): Position[][] {
  if (g.type === 'LineString') return [g.coordinates];
  if (g.type === 'MultiLineString') return g.coordinates;
  return [];
}

function point(g: Geometry): Position | null {
  if (g.type === 'Point') return g.coordinates;
  const polys = polygons(g);
  const ring = polys[0]?.[0];
  if (!ring || ring.length === 0) return null;
  let sx = 0;
  let sy = 0;
  for (const p of ring) {
    sx += p[0];
    sy += p[1];
  }
  return [sx / ring.length, sy / ring.length];
}

/**
 * One-way from Overture `access_restrictions`: a whole-segment, all-day `denied` rule with a heading that covers motor
 * vehicles. ponytail: rules limited to part of a segment (`between`) or to times are ignored (two-way).
 */
export function onewayOf(rules: unknown): -1 | 0 | 1 {
  if (!Array.isArray(rules)) return 0;
  for (const rule of rules as unknown[]) {
    if (!rule || typeof rule !== 'object') continue;
    const r = rule as Record<string, unknown>;
    const when = r['when'];
    if (r['access_type'] !== 'denied' || !when || typeof when !== 'object') continue;
    const w = when as Record<string, unknown>;
    if (w['between'] || w['during'] || w['vehicle'] || w['recognized'] || w['using']) continue;
    const mode = w['mode'];
    if (Array.isArray(mode) && !mode.some((m) => m === 'motor_vehicle' || m === 'car' || m === 'vehicle')) continue;
    if (w['heading'] === 'backward') return 1;
    if (w['heading'] === 'forward') return -1;
  }
  return 0;
}

async function load(name: string): Promise<RawFile> {
  return JSON.parse(await readFile(`${PATHS.raw}/${name}.json`, 'utf8')) as RawFile;
}

export async function normalize(log: (m: string) => void): Promise<Features> {
  const [seg, bld, lu, land, water, infra, places] = await Promise.all(
    ['segments', 'buildings', 'land_use', 'land', 'water', 'infrastructure', 'places'].map(load),
  );
  if (!seg || !bld || !lu || !land || !water || !infra || !places) throw new Error('normalize: missing raw layer');
  const access = await load('segment_access');
  const oneway = new Map<string, -1 | 1>();
  for (const r of access.rows) {
    const o = onewayOf(r.props['access_restrictions']);
    if (o !== 0) oneway.set(r.id, o);
  }

  const roads: Road[] = [];
  for (const r of seg.rows) {
    if (r.props['subtype'] !== 'road') continue;
    const cls = str(r.props['class']) ?? 'unknown';
    const subclass = str(r.props['subclass']);
    const names = parseNames(r.props['names']);
    const width = roadWidth(cls, subclass, names, r.props['width_rules']);
    for (const line of lines(r.geometry)) {
      if (line.length < 2) continue;
      roads.push({
        id: r.id,
        cls,
        subclass,
        width,
        names,
        bridge: flagsContain(r.props['road_flags'], 'is_bridge'),
        tunnel: flagsContain(r.props['road_flags'], 'is_tunnel'),
        oneway: oneway.get(r.id) ?? 0,
        points: line.map(toXZ),
      });
    }
  }

  const buildings: Building[] = [];
  for (const b of bld.rows) {
    if (b.props['is_underground'] === true) continue;
    const sources = b.props['sources'];
    const dataset =
      Array.isArray(sources) && sources[0] && typeof sources[0] === 'object'
        ? (str((sources[0] as Record<string, unknown>)['dataset']) ?? 'unknown')
        : 'unknown';
    const names = parseNames(b.props['names']);
    for (const poly of polygons(b.geometry)) {
      const rings = poly.map((ring) => ring.map(toXZ));
      if ((rings[0]?.length ?? 0) < 4) continue;
      buildings.push({
        id: b.id,
        rings,
        height: num(b.props['height']),
        floors: num(b.props['num_floors']),
        names,
        source: dataset,
        cls: str(b.props['class']),
      });
    }
  }

  const areas: Area[] = [];
  const waterLines: WaterLine[] = [];
  const pushAreas = (file: RawFile, layer: Area['layer']): void => {
    for (const a of file.rows) {
      const cls = str(a.props['class']) ?? str(a.props['subtype']) ?? 'unknown';
      const ground: GroundClass | null = layer === 'water' ? GroundClass.water : (GROUND_BY_CLASS[cls] ?? null);
      const names = parseNames(a.props['names']);
      for (const poly of polygons(a.geometry)) {
        areas.push({ id: a.id, layer, cls, ground, names, rings: poly.map((ring) => ring.map(toXZ)) });
      }
      if (layer === 'water') {
        for (const line of lines(a.geometry)) {
          const width = cls === 'river' ? 12 : cls === 'canal' ? 6 : 3;
          waterLines.push({ id: a.id, cls, width, points: line.map(toXZ) });
        }
      }
    }
  };
  pushAreas(lu, 'land_use');
  pushAreas(land, 'land');
  pushAreas(water, 'water');

  const pois: Poi[] = [];
  for (const p of places.rows) {
    const pt = point(p.geometry);
    if (!pt) continue;
    const [x, z] = toXZ(pt);
    const cats = p.props['categories'];
    const category =
      str(p.props['basic_category']) ??
      (cats && typeof cats === 'object' ? str((cats as Record<string, unknown>)['primary']) : null) ??
      'unknown';
    pois.push({ id: p.id, layer: 'places', category, names: parseNames(p.props['names']), x, z });
  }
  for (const p of infra.rows) {
    const pt = point(p.geometry);
    if (!pt) continue;
    const [x, z] = toXZ(pt);
    pois.push({
      id: p.id,
      layer: 'infrastructure',
      category: str(p.props['class']) ?? 'unknown',
      names: parseNames(p.props['names']),
      x,
      z,
    });
  }

  log(
    `04 normalize: ${roads.length} road lines, ${buildings.length} buildings, ${areas.length} areas, ${waterLines.length} water lines, ${pois.length} pois`,
  );
  return { release: seg.release, roads, buildings, areas, waterLines, pois };
}

/** Parapet above the top storey of an ordinary building; its roof deck sits this far under the wall top. */
export const PARAPET_M = 0.9;

/** A usable `height` tag, or null when the storeys decide the height (`buildingStoreys`). */
export function taggedHeight(b: Building): number | null {
  return b.height !== null && b.height > 2 && b.height < 400 ? b.height : null;
}

/**
 * Storeys from the floors tag, else a seeded guess (95 % of Erbil footprints carry neither tag). Larger footprints
 * lean taller: sheds and annexes 1–2, house plots 1–3, blocks 2–5; the old core around the Citadel is 2–4.
 */
export function buildingStoreys(b: Building, seed: number, area: number, oldCore: boolean): number {
  if (b.floors !== null && b.floors > 0 && b.floors < 120) return Math.round(b.floors);
  const [first, cdf] =
    area < 40
      ? [1, [0.75]]
      : oldCore
        ? [2, [0.35, 0.8]]
        : area < 120
          ? [1, [0.25, 0.8]]
          : area < 300
            ? [1, [0.1, 0.55, 0.9]]
            : [2, [0.25, 0.65, 0.9]];
  const r = (seed % 100) / 100;
  const i = cdf.findIndex((c) => r < c);
  return first + (i < 0 ? cdf.length : i);
}

/** Tallest height-to-width ratio (height / √area) believed: tiny footprints tagged 20+ floors are mapping errors. */
export const MAX_SLENDERNESS = 5;
/** A height tag this close to whole storeys + parapet is snapped onto them, so the floor lines meet the parapet. */
export const STOREY_SNAP_M = 0.6;

/**
 * Final wall height of an ordinary building: tagged heights snapped to whole storeys of `floorHeight` (+ parapet)
 * when within `STOREY_SNAP_M`, otherwise storeys + parapet; then capped at `MAX_SLENDERNESS` × √area, rounded down to
 * whole storeys (at least one).
 */
export function buildingHeight(tagged: number | null, storeys: number, floorHeight: number, area: number): number {
  let h = storeys * floorHeight + PARAPET_M;
  if (tagged !== null) {
    const n = Math.max(1, Math.round((tagged - PARAPET_M) / floorHeight));
    const snapped = n * floorHeight + PARAPET_M;
    h = Math.abs(snapped - tagged) <= STOREY_SNAP_M ? snapped : tagged;
  }
  const cap = MAX_SLENDERNESS * Math.sqrt(area);
  if (h <= cap) return h;
  return Math.max(1, Math.floor((cap - PARAPET_M) / floorHeight)) * floorHeight + PARAPET_M;
}
