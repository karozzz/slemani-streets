import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { makeProjection, type Projection } from '../../src/engine/geo/projection.ts';
import { MapLabelsSchema, type MapLabel } from '../../src/content/mapLabelData.ts';

/**
 * Map labels (main streets, districts, main public places) from OpenStreetMap via Overpass, in local metres.
 * Output: src/content/mapLabels.json (small, bundled). Run: npx tsx tools/city/14-labels.ts
 * Only streets, districts, universities, museums and parks: no shops, malls, hotels or clinics (CLAUDE.md culture
 * rules: no real business names).
 */
const OVERPASS = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';
const OUT = new URL('../../src/content/mapLabels.json', import.meta.url);
const MANIFEST = new URL('../../public/city/manifest.json', import.meta.url);

const STREET_RANK: Record<string, number> = { motorway: 1, trunk: 1, primary: 2, secondary: 3, tertiary: 4 };

const Tags = z.record(z.string(), z.string());
const OsmElement = z.object({
  type: z.enum(['node', 'way', 'relation']),
  tags: Tags.default({}),
  lat: z.number().optional(),
  lon: z.number().optional(),
  center: z.object({ lat: z.number(), lon: z.number() }).optional(),
  geometry: z.array(z.object({ lat: z.number(), lon: z.number() })).optional(),
});
type OsmElement = z.infer<typeof OsmElement>;
const OverpassReply = z.object({ elements: z.array(OsmElement) });

const ARABIC_SCRIPT = /[؀-ۿ]/;
const LATIN = /[A-Za-z]/;
/** Letters Sorani uses and Arabic doesn't: an Arabic-script name without any of them is Arabic, not Kurdish. */
const SORANI_LETTERS = /[ەێۆڕڵڤگچپژکی]/;
/** Neighbourhood block numbers ("Kani Ba 318", "نەورۆز ٣٢٠") and bare road refs ("119-2"). */
const TRAILING_DASH = /[\s\u200C\-–—]+$/;
/** Street numbers in front of names ("22 Piramerd"). */
const LEADING_NUMBER = /^[0-9٠-٩۰-۹]+\s+/;
const TRAILING_NUMBER = /[\s‌]*[0-9٠-٩۰-۹]+$/;
const ONLY_NUMBERS = /^[\s0-9٠-٩۰-۹-]+$/;
/**
 * Sorani spellings for names OSM has only in Latin (or Arabic) script: poets, cities and figures the streets and
 * districts are named after. Names whose Sorani form isn't certain are left out and show as in OSM.
 */
const SORANI_NAMES: Record<string, string> = {
  'Kani Shakraw': 'کانی شەکراو',
  Srwsht: 'سروشت',
  'Kani Ba': 'کانی با',
  Sharafkhan: 'شەرەفخان',
  ماردين: 'ماردین',
  'Haji Mala Ali': 'حاجی مەلا عەلی',
  'Safin Street': 'شەقامی سەفین',
  Piramerd: 'پیرەمێرد',
  Peramerd: 'پیرەمێرد',
  Halmet: 'هەڵمەت',
  'Muherram Mohammed Ameen': 'موحەڕەم محەمەد ئەمین',
  'Pasha Kura': 'پاشای کۆرە',
  Ashti: 'ئاشتی',
  Ararat: 'ئارارات',
  Meer: 'میر',
  'Aziz Nasin': 'عەزیز نەسین',
  Sara: 'سارا',
  Zargata: 'زەرگەتە',
  Soran: 'سۆران',
  Aweza: 'ئاوێزە',
  'Ahmad Mukhtar Jaff': 'ئەحمەد موختار جاف',
  'Izzat Abdul Aziz': 'عیزەت عەبدولعەزیز',
  Shan: 'شان',
  Ardahan: 'ئەردەهان',
  'Muestafa Khoshnaw': 'مستەفا خۆشناو',
  'Ahmad Qaya': 'ئەحمەد کایا',
  Sharaban: 'شارەبان',
  'Simko Shikak': 'سمکۆی شکاک',
  'Ali Kamal': 'عەلی کەمال',
  Rand: 'ڕەند',
  Kurdi: 'کوردی',
  Shiraz: 'شیراز',
  'Muhammad Qudsi': 'محەمەد قودسی',
  'Sara Khatun': 'سارا خاتوون',
  Kurdestan: 'کوردستان',
  Kurdistan: 'کوردستان',
  Darsim: 'دەرسیم',
  'Yalmaz Gonai': 'یەڵماز گونەی',
  Nawroz: 'نەورۆز',
  'Sherko Bekas': 'شێرکۆ بێکەس',
  Urfa: 'ئورفە',
  Shameran: 'شامیران',
  Myandwaw: 'میاندواو',
  'Ahmadi Khani': 'ئەحمەدی خانی',
  'Ashti Street': 'شەقامی ئاشتی',
  'Baba Gurgur Street': 'شەقامی بابە گوڕگوڕ',
  Bakrajo: 'بەکرەجۆ',
  'Şeqamî Bekreco': 'شەقامی بەکرەجۆ',
  'Bana Street': 'شەقامی بانە',
  ChwarBagh: 'چوارباخ',
  ChwarBakh: 'چوارباخ',
  'Dyar Bakr Street': 'شەقامی دیاربەکر',
  'Goizha Street': 'شەقامی گۆیژە',
  'Kak Ahmadi Shekh Street': 'شەقامی کاک ئەحمەدی شێخ',
  'Kamaran Mukri': 'کامەران موکری',
  'Kherullah Abdul Karem': 'خەیروڵڵا عەبدولکەریم',
  'Madam Mitterrand': 'مادام میتران',
  'Mahwi Street': 'شەقامی مەحوی',
  'Malik Mahmud Street': 'شەقامی مەلیک مەحمود',
  'Mamostayan Street': 'شەقامی مامۆستایان',
  'New Chwar Chra Road': 'ڕێگای نوێی چوارچرا',
  'Qasimlu Street': 'شەقامی قاسملو',
  'Saaed Qazaz': 'سەعید قەزاز',
  'Saiwan Street': 'شەقامی سەیوان',
  'Shekh Muhammadi Khal Street': 'شەقامی شێخ محەمەدی خاڵ',
  Sirwan: 'سیروان',
  Wafayee: 'وەفایی',
  'gulabakh street': 'شەقامی گوڵەباخ',
  'shekh muhedin main road': 'ڕێگای سەرەکیی شێخ موحیەدین',
};

function clean(name: string | undefined): string | undefined {
  if (!name) return undefined;
  // Trailing dashes first ("ئیسکان -", "مامۆستایان٢ -"), then the block number they were hiding, then any dash left.
  const text = name
    .replace(LEADING_NUMBER, '')
    .replace(TRAILING_DASH, '')
    .replace(TRAILING_NUMBER, '')
    .replace(TRAILING_DASH, '')
    .trim();
  return text && !ONLY_NUMBERS.test(text) ? text : undefined;
}

/** Sorani from name:ckb, else the default name when it is written in Sorani (most of Slemani's OSM names are). */
function names(tags: Record<string, string>): MapLabel['text'] | null {
  const name = tags.name;
  const sorani = name !== undefined && SORANI_LETTERS.test(name);
  const latin = name !== undefined && LATIN.test(name) && !ARABIC_SCRIPT.test(name);
  const en = clean(tags['name:en']) ?? (latin ? clean(name) : undefined);
  const ckb =
    clean(tags['name:ckb']) ??
    (sorani ? clean(name) : undefined) ??
    (en ? SORANI_NAMES[en] : undefined) ??
    (name ? SORANI_NAMES[clean(name) ?? ''] : undefined);
  const ar = clean(tags['name:ar']) ?? (name && ARABIC_SCRIPT.test(name) && !sorani ? clean(name) : undefined);
  if (!ckb && !en && !ar) return null;
  return { ...(ckb ? { ckb } : {}), ...(en ? { en } : {}), ...(ar ? { ar } : {}) };
}

function placeKind(tags: Record<string, string>): { kind: MapLabel['kind']; rank: number } | null {
  if (tags.place === 'suburb' || tags.place === 'quarter') return { kind: 'district', rank: 1 };
  if (tags.place === 'neighbourhood') return { kind: 'district', rank: 2 };
  // Main public places only: OSM's attraction/hospital tags here are mostly hotels, markets and private clinics.
  if (tags.amenity === 'university' || tags.tourism === 'museum') return { kind: 'place', rank: 2 };
  if (tags.leisure === 'park') return { kind: 'place', rank: 3 };
  return null;
}

/** A street's name repeats along it at most this often (metres), so it is readable zoomed in near the player. */
export const STREET_LABEL_SPACING_M = 500;

/**
 * Pure: OSM elements → labels. Streets get a label at the middle vertex of each way (a bbox centre can fall beside a
 * curved road), longest ways first, thinned so one name never repeats within STREET_LABEL_SPACING_M; a street's rank
 * is its most important road class. Duplicate place names keep the first. Anything outside the city is dropped.
 */
export function buildLabels(
  elements: readonly OsmElement[],
  proj: Projection,
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number },
): MapLabel[] {
  const inside = (x: number, z: number): boolean =>
    x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
  const streets = new Map<
    string,
    { rank: number; text: MapLabel['text']; ways: { x: number; z: number; length: number }[] }
  >();
  const places = new Map<string, MapLabel>();
  for (const el of elements) {
    const text = names(el.tags);
    if (!text) continue;
    const key = text.ckb ?? text.en ?? text.ar ?? '';
    const streetRank = STREET_RANK[el.tags.highway ?? ''];
    if (el.type === 'way' && streetRank !== undefined && el.geometry && el.geometry.length >= 2) {
      const pts = el.geometry.map((g) => proj.toLocal(g.lat, g.lon));
      let length = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        if (a && b) length += Math.hypot(b.x - a.x, b.z - a.z);
      }
      const mid = pts[Math.floor(pts.length / 2)];
      if (!mid || !inside(mid.x, mid.z)) continue;
      const street = streets.get(key) ?? { rank: streetRank, text, ways: [] };
      street.rank = Math.min(street.rank, streetRank);
      // Ways of one street carry different translations: keep the first of each language.
      street.text = { ...text, ...street.text };
      street.ways.push({ x: Math.round(mid.x), z: Math.round(mid.z), length });
      streets.set(key, street);
      continue;
    }
    const kind = placeKind(el.tags);
    const at = el.center ?? (el.lat !== undefined && el.lon !== undefined ? { lat: el.lat, lon: el.lon } : undefined);
    // Main places show in Sorani only; the Latin-only ones are small parks and stray tags.
    if (!kind || !at || places.has(key) || (kind.kind === 'place' && !text.ckb)) continue;
    const p = proj.toLocal(at.lat, at.lon);
    if (!inside(p.x, p.z)) continue;
    places.set(key, { ...kind, text, x: Math.round(p.x), z: Math.round(p.z) });
  }
  const streetLabels: MapLabel[] = [];
  for (const { rank, text, ways } of streets.values()) {
    const kept: { x: number; z: number }[] = [];
    for (const w of [...ways].sort((a, b) => b.length - a.length)) {
      if (kept.some((k) => Math.hypot(k.x - w.x, k.z - w.z) < STREET_LABEL_SPACING_M)) continue;
      kept.push(w);
      streetLabels.push({ kind: 'street', rank, text, x: w.x, z: w.z });
    }
  }
  // Stable: within a rank, places and districts before streets, and each street's longest way first.
  return [...places.values(), ...streetLabels].sort((a, b) => a.rank - b.rank);
}

/** Public Overpass servers shed load with 502/504: retry a few times with growing pauses. */
async function overpass(query: string, attempts = 5): Promise<OsmElement[]> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'slemani-streets-city-pipeline' },
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(120_000),
    }).catch((error: unknown) => error as Error);
    if (!(res instanceof Error) && res.ok) return OverpassReply.parse(await res.json()).elements;
    const why = res instanceof Error ? res.message : `HTTP ${res.status}`;
    if (attempt >= attempts) throw new Error(`Overpass failed after ${attempts} attempts: ${why}`);
    console.warn(`Overpass ${why}, retrying (${attempt}/${attempts})`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 30_000));
  }
}

async function main(): Promise<void> {
  const manifest = z
    .object({
      origin: z.object({ lat: z.number(), lon: z.number() }),
      bbox: z.object({ minLat: z.number(), minLon: z.number(), maxLat: z.number(), maxLon: z.number() }),
      bounds: z.object({ minX: z.number(), minZ: z.number(), maxX: z.number(), maxZ: z.number() }),
    })
    .parse(JSON.parse(await readFile(MANIFEST, 'utf8')));
  const b = manifest.bbox;
  const box = `(${b.minLat},${b.minLon},${b.maxLat},${b.maxLon})`;
  // Two small queries: one combined request times out on the public Overpass servers.
  const streets = `[out:json][timeout:90];way["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"]["name"]${box};out tags geom;`;
  const places = `[out:json][timeout:90];(
    node["place"~"^(suburb|quarter|neighbourhood)$"]["name"]${box};
    nwr["amenity"="university"]["name"]${box};
    nwr["tourism"="museum"]["name"]${box};
    nwr["leisure"="park"]["name"]${box};
  );out tags center;`;
  const elements = [...(await overpass(streets)), ...(await overpass(places))];
  const labels = MapLabelsSchema.parse(buildLabels(elements, makeProjection(manifest.origin), manifest.bounds));
  await writeFile(OUT, `${JSON.stringify(labels)}\n`);
  const count = (kind: MapLabel['kind']): number => labels.filter((l) => l.kind === kind).length;
  console.log(`labels: ${count('street')} streets, ${count('district')} districts, ${count('place')} places`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error: unknown) => {
    console.error('labels failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
