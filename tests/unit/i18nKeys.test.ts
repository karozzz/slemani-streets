import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DAILY_POOL, WELCOME_TASKS } from '../../src/content/dayList';
import { FACIAL_HAIR, HAIR_STYLES } from '../../src/content/character';
import { LOOKS, OUTFIT_CARDS } from '../../src/content/studio';
import { MILESTONES, STAT_DEFS } from '../../src/content/features';
import { milestoneShown, statShown } from '../../src/game/features/moduleRegistry';
import { JOB_KINDS } from '../../src/content/jobs';
import { PHOTO_LOOK_IDS } from '../../src/content/photoMode';
import { PickupKindSchema } from '../../src/content/pickups';
import { POETS } from '../../src/content/poemPages';
import { RACE_ROUTES } from '../../src/content/races';
import { ShopKindSchema } from '../../src/content/shops';
import { MOD_KINDS, RIM_FINISHES, RIM_STYLES, TINTS, WORKSHOP } from '../../src/content/workshop';

type Json = { [k: string]: Json | string };
const LANGS = ['en', 'ckb', 'ar'] as const;

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );

function flat(o: Json, prefix: string, out: Map<string, string>): void {
  for (const [k, v] of Object.entries(o)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'object') flat(v, key, out);
    else out.set(key, v);
  }
}

/** Every key of every namespace (shared files plus per-feature bundles) for one language. */
function textsFor(lng: string): Map<string, string> {
  const out = new Map<string, string>();
  const files = [...walk('public/locales'), ...walk('src/ui/features')].filter(
    (f) => f.endsWith('.json') && (f.includes(`/locales/${lng}/`) || f.endsWith(`.${lng}.json`)),
  );
  for (const f of files) flat(JSON.parse(readFileSync(f, 'utf8')) as Json, '', out);
  return out;
}
const keysFor = (lng: string): Set<string> => new Set(textsFor(lng).keys());

/** A translation that drops or renames a `{{placeholder}}` shows a blank or a literal `{{n}}` to players. */
describe('i18n placeholders', () => {
  const holes = (s: string): string =>
    [...new Set([...s.matchAll(/\{\{\s*([\w.]+)/g)].map((m) => m[1]))].sort().join(',');
  const en = textsFor('en');
  for (const lng of ['ckb', 'ar'] as const) {
    it(`${lng} keeps the placeholders of en`, () => {
      const other = textsFor(lng);
      const bad = [...en].filter(([k, v]) => other.has(k) && holes(v) !== holes(other.get(k) ?? ''));
      expect(bad.map(([k]) => k)).toEqual([]);
    });
  }
});

// Closed unions that live as types only (no runtime list); keep in step with the components that build the keys.
const TEA_DIRS = ['ahead', 'behind', 'left', 'right'];
const LIE_LOW = ['clear', 'seen', 'left'];
const PHONE_APPS = ['messages', 'contacts', 'jobs', 'races'];
const WORKSHOP_TABS = ['paint', 'wheels', 'tint', 'plate'];
const WORKSHOP_NOTES = ['repaired', 'resprayed', 'fitted', 'poor', 'locked', 'seen'];
/** Every `npc.`/`mission.`/`story.` key the mission content names. */
const missionKeys = [
  ...new Set(
    [...readFileSync('src/content/missions.ts', 'utf8').matchAll(/'((?:npc|mission|story)\.[\w.]+)'/g)].map(
      (m) => m[1] ?? '',
    ),
  ),
];

const PLURALS = ['_zero', '_one', '_two', '_few', '_many', '_other'];

describe('i18n keys used in src', () => {
  const sets = Object.fromEntries(LANGS.map((l) => [l, keysFor(l)])) as Record<(typeof LANGS)[number], Set<string>>;
  const known = (set: Set<string>, k: string): boolean =>
    set.has(k) || PLURALS.some((p) => set.has(k + p)) || [...set].some((a) => a.startsWith(`${k}.`));

  const used = new Set<string>();
  for (const f of walk('src').filter((p) => /\.tsx?$/.test(p))) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\bt\(\s*['"]([^'"$]+)['"]/g)) used.add((m[1] ?? '').replace(/^\w+:/, ''));
    for (const m of src.matchAll(/i18nKey=["']([^"']+)["']/g)) used.add(m[1] ?? '');
  }

  it('finds the literal keys', () => expect(used.size).toBeGreaterThan(100));

  for (const lng of LANGS) {
    it(`has every literal t('key') in ${lng}`, () => {
      expect([...used].filter((k) => !known(sets[lng], k))).toEqual([]);
    });
  }
});

/** Keys built from content ids (`t(`job.title.${kind}`)`): every id the content defines needs its text. */
describe('i18n keys built from content ids', () => {
  const sets = Object.fromEntries(LANGS.map((l) => [l, keysFor(l)])) as Record<(typeof LANGS)[number], Set<string>>;
  const families: Record<string, readonly string[]> = {
    ...Object.fromEntries(
      ['job.title', 'job.start', 'job.about'].map((p) => [p, JOB_KINDS.map((k) => `${p}.${k}`)] as const),
    ),
    pickup: PickupKindSchema.options.map((k) => `pickup.${k}`),
    'shop.title': ShopKindSchema.options.flatMap((k) => [`shop.${k}.title`, `shop.${k}.hello`, `shop.${k}.thanks`]),
    stats: STAT_DEFS.filter((d) => statShown(d)).map((d) => `stats.${d.id}`),
    milestone: MILESTONES.filter((m) => milestoneShown(m)).flatMap((m) => [
      `milestone.${m.id}.title`,
      `milestone.${m.id}.text`,
    ]),
    poet: POETS.flatMap((p) => [`poet.${p.id}.name`, `poet.${p.id}.line`]),
    races: RACE_ROUTES.map((r) => `races.route.${r.id}`),
    photo: PHOTO_LOOK_IDS.map((k) => `photo.look.${k}`),
    paint: WORKSHOP.paints.map((p) => `workshop.paint.${p.id}`),
    kinds: MOD_KINDS.map((k) => `workshop.kind.${k}`),
    'barks.dir': TEA_DIRS.map((d) => `barks.dir.${d}`),
    'home.lieLow': LIE_LOW.map((k) => `home.lieLow.${k}`),
    'phone.app': PHONE_APPS.map((a) => (a === 'races' ? 'races.app' : `phone.app.${a}`)),
    'workshop.tab': WORKSHOP_TABS.map((k) => `workshop.tab.${k}`),
    'workshop.note': WORKSHOP_NOTES.map((k) => `workshop.note.${k}`),
    'workshop.mod': [
      ...RIM_STYLES.map((k) => `workshop.mod.rim.${k}`),
      ...RIM_FINISHES.map((k) => `workshop.mod.finish.${k}`),
      ...TINTS.map((k) => `workshop.mod.tint.${k}`),
    ],
    missions: missionKeys,
    studio: [
      ...LOOKS.map((l) => `studio.look.${l}`),
      ...OUTFIT_CARDS.map((o) => `creator.outfits.${o.outfit}`),
      ...OUTFIT_CARDS.filter((o) => o.coversHair).map((o) => `studio.hairCovered.${o.outfit}`),
      ...HAIR_STYLES.map((h) => `creator.hairStyles.${h}`),
      ...FACIAL_HAIR.map((f) => `creator.facialHairs.${f}`),
      ...['slim', 'average', 'heavy'].map((b) => `creator.builds.${b}`),
    ],
    list: [...WELCOME_TASKS, ...DAILY_POOL].map((t) => `list.task.${t.id}`),
  };
  for (const [name, keys] of Object.entries(families)) {
    it(`${name}: every id has text in en, ckb and ar`, () => {
      expect(keys.length).toBeGreaterThan(0);
      for (const lng of LANGS)
        expect(
          keys.filter((k) => !sets[lng].has(k)),
          lng,
        ).toEqual([]);
    });
  }
});
