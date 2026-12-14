import {
  parquetMetadataAsync,
  parquetReadObjects,
  parquetSchema,
  type AsyncBuffer,
  type FileMetaData,
} from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { OVERTURE_BUCKET, OVERTURE_RELEASE, type BBox } from '../00-config.ts';
import { decodeWkb, type Geometry } from './wkb.ts';

/** Reads Overture Maps GeoParquet for a bbox using HTTP range requests (ADR-021). */

export interface OvertureRow {
  readonly id: string;
  readonly geometry: Geometry;
  readonly props: Record<string, unknown>;
}

async function withRetry<T>(what: string, fn: () => Promise<T>): Promise<T> {
  let delay = 2000;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= 5) throw err;
      console.warn(`${what}: attempt ${attempt} failed (${String(err)}), retrying in ${delay / 1000}s`);
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

/** HTTP range-request buffer with retries (the build proxy occasionally drops long transfers). */
async function rangeBuffer(url: string): Promise<AsyncBuffer> {
  const head = await withRetry(`HEAD ${url}`, async () => {
    const res = await fetch(url, { method: 'HEAD' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  });
  const byteLength = Number(head.headers.get('content-length'));
  return {
    byteLength,
    slice(start: number, end?: number): Promise<ArrayBuffer> {
      const last = (end ?? byteLength) - 1;
      return withRetry(`GET ${url} [${start}-${last}]`, async () => {
        const res = await fetch(url, { headers: { Range: `bytes=${start}-${last}` } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      });
    },
  };
}

async function listKeys(prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const params = new URLSearchParams({ 'list-type': '2', prefix });
    if (token) params.set('continuation-token', token);
    const res = await fetch(`${OVERTURE_BUCKET}/?${params.toString()}`);
    if (!res.ok) throw new Error(`S3 list ${prefix}: HTTP ${res.status}`);
    const xml = await res.text();
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
      const key = m[1];
      if (key?.endsWith('.parquet')) keys.push(key);
    }
    const next = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
    token = next?.[1];
  } while (token);
  return keys;
}

function statNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  return undefined;
}

interface RowGroupRange {
  readonly start: number;
  readonly end: number;
}

function intersectingRowGroups(md: FileMetaData, bbox: BBox): RowGroupRange[] {
  const out: RowGroupRange[] = [];
  let start = 0;
  for (const rg of md.row_groups) {
    const n = Number(rg.num_rows);
    const stat = (path: string, which: 'min' | 'max'): number | undefined => {
      const col = rg.columns.find((c) => c.meta_data?.path_in_schema.join('.') === path);
      const s = col?.meta_data?.statistics;
      return statNumber(which === 'min' ? (s?.min_value ?? s?.min) : (s?.max_value ?? s?.max));
    };
    const xmin = stat('bbox.xmin', 'min');
    const xmax = stat('bbox.xmax', 'max');
    const ymin = stat('bbox.ymin', 'min');
    const ymax = stat('bbox.ymax', 'max');
    const hit =
      xmin === undefined ||
      xmax === undefined ||
      ymin === undefined ||
      ymax === undefined ||
      !(xmin > bbox.maxLon || xmax < bbox.minLon || ymin > bbox.maxLat || ymax < bbox.minLat);
    if (hit) out.push({ start, end: start + n });
    start += n;
  }
  return out;
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function toGeometry(v: unknown): Geometry | undefined {
  if (v instanceof Uint8Array) return decodeWkb(v);
  if (v && typeof v === 'object' && 'type' in v && 'coordinates' in v) return v as Geometry;
  return undefined;
}

function normalizeValue(v: unknown): unknown {
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Uint8Array) return undefined;
  if (Array.isArray(v)) return v.map(normalizeValue);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = normalizeValue(val);
    return out;
  }
  return v;
}

export async function readOvertureType(
  theme: string,
  type: string,
  bbox: BBox,
  columns: readonly string[],
  log: (msg: string) => void,
): Promise<OvertureRow[]> {
  const prefix = `release/${OVERTURE_RELEASE}/theme=${theme}/type=${type}/`;
  const keys = await listKeys(prefix);
  log(`${theme}/${type}: ${keys.length} files, scanning footers`);
  const files = await mapLimit(keys, 16, async (key) => {
    const file = await rangeBuffer(`${OVERTURE_BUCKET}/${key}`);
    const md = await parquetMetadataAsync(file);
    return { key, file, md, groups: intersectingRowGroups(md, bbox) };
  });
  const hits = files.filter((f) => f.groups.length > 0);
  log(`${theme}/${type}: ${hits.reduce((a, f) => a + f.groups.length, 0)} row groups in ${hits.length} files`);

  const rows: OvertureRow[] = [];
  const first = hits[0];
  if (!first) return rows;
  const topLevel = new Set(parquetSchema(first.md).children.map((c) => c.element.name));
  const present = columns.filter((c) => topLevel.has(c));
  const missing = columns.filter((c) => !topLevel.has(c));
  if (missing.length > 0) log(`${theme}/${type}: columns not in schema: ${missing.join(', ')}`);
  const cols = Array.from(new Set(['id', 'bbox', 'geometry', ...present]));
  for (const f of hits) {
    for (const g of f.groups) {
      const objects = (await parquetReadObjects({
        file: f.file,
        metadata: f.md,
        columns: cols,
        rowStart: g.start,
        rowEnd: g.end,
        compressors,
      })) as Array<Record<string, unknown>>;
      for (const o of objects) {
        const b = o['bbox'] as { xmin: number; xmax: number; ymin: number; ymax: number } | undefined;
        if (b && (b.xmin > bbox.maxLon || b.xmax < bbox.minLon || b.ymin > bbox.maxLat || b.ymax < bbox.minLat))
          continue;
        const geometry = toGeometry(o['geometry']);
        if (!geometry) continue;
        const props: Record<string, unknown> = {};
        for (const c of present) props[c] = normalizeValue(o[c]);
        rows.push({ id: String(o['id']), geometry, props });
      }
    }
  }
  log(`${theme}/${type}: ${rows.length} features in bbox`);
  return rows;
}
