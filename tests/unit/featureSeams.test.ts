import { readFileSync, readdirSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { z } from 'zod';
import { NEW_PROGRESS } from '../../src/content/character';
import { FeatureSaveSchema, MILESTONES, SLICES_MAX_CHARS, STAT_DEFS } from '../../src/content/features';
import { PAD, applyPad, padControls, type PadSnapshot } from '../../src/engine/input/GamepadInput';
import { actionForKey } from '../../src/game/features/actions';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import { featureStore, liveFeatureBlips } from '../../src/game/features/featureStore';
import type { FeatureHost, GameHost, HeatView, ModuleHost } from '../../src/game/features/host';
import type { CameraPose, FeatureModule } from '../../src/game/features/module';
import { FEATURE_MODULE_IDS, createModules, milestoneShown, statShown } from '../../src/game/features/moduleRegistry';
import createSearchCircle, {
  SEARCH_TIP_KEY,
  liveSearch,
  searchTip,
} from '../../src/game/features/modules/searchCircle';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { ringOnScreen, overlay as searchOverlay } from '../../src/ui/features/searchCircle/overlay';
import { parseBundlePath } from '../../src/ui/i18n';
import type { Ctx2D } from '../../src/ui/map/drawMap';
import type { MapView } from '../../src/ui/map/mapView';
import { drawOverlays, type MapOverlay } from '../../src/ui/map/overlays';
import { gameHost } from './helpers/gameHost';

const base: FeatureHost = {
  root: new Group(),
  humanMaterial: new MeshBasicMaterial(),
  toGeo: (x, z) => ({ lat: x, lon: z }),
  toWorld: () => ({ x: 9000, z: 9000 }),
  pavement: () => null,
  settled: () => false,
  inCity: () => true,
  needs: () => ({ health: 100, maxHealth: 100, armor: 0, maxArmor: 100 }),
  heal: () => undefined,
  addArmor: () => undefined,
  addCash: () => undefined,
};

function world(over: Partial<FeatureWorld> = {}): FeatureWorld {
  return {
    mode: 'foot',
    x: 0,
    y: 0,
    z: 0,
    carSpeed: 0,
    heat: 0,
    escapes: 0,
    knockedOut: false,
    travelling: false,
    missionActive: false,
    indoors: false,
    hour: 12,
    speed: 0,
    yaw: 0,
    ...over,
  };
}

/** A module that records what the hub calls and exposes its host. */
function probeModule(id: string, over: Partial<FeatureModule> = {}): FeatureModule & { host: ModuleHost | null } {
  const m: FeatureModule & { host: ModuleHost | null } = {
    id,
    host: null,
    bind(h) {
      m.host = h;
    },
    ...over,
  };
  return m;
}

describe('module discovery', () => {
  it('finds the search circle module by its file and builds fresh instances', () => {
    expect(FEATURE_MODULE_IDS.has('searchCircle')).toBe(true);
    const a = createModules();
    const b = createModules();
    expect(a.map((m) => m.id)).toContain('searchCircle');
    expect(a[0]).not.toBe(b[0]);
  });

  it('fails loudly when a module id differs from its file name', () => {
    expect(() => createModules([{ id: 'food', create: () => probeModule('fod') }])).toThrow(/declares id "fod"/);
  });

  it('hides stat rows and milestones of absent modules (races has no writer yet)', () => {
    const races = STAT_DEFS.find((d) => d.id === 'races');
    if (!races) throw new Error('no races row');
    expect(statShown(races, new Set())).toBe(false);
    expect(statShown(races, new Set(['races']))).toBe(true);
    const baseline = STAT_DEFS.find((d) => d.id === 'd_b0');
    expect(baseline && statShown(baseline, new Set(['dayList']))).toBe(false);
    const meal = MILESTONES.find((m) => m.id === 'first_meal');
    if (!meal) throw new Error('no first_meal');
    expect(milestoneShown(meal, new Set())).toBe(false);
    expect(STAT_DEFS.length).toBeLessThanOrEqual(64);
  });
});

describe('the hub runs modules', () => {
  beforeEach(() => featureStore.setState({ placeNear: null }));

  it('passes every game call through to the game host unchanged', () => {
    const spies: Partial<Record<keyof GameHost, ReturnType<typeof vi.fn>>> = {};
    const plain = gameHost(base);
    const over: Partial<GameHost> = {};
    for (const key of Object.keys(plain) as Array<keyof GameHost>) {
      const v = plain[key];
      if (typeof v !== 'function' || key in base) continue;
      const spy = vi.fn();
      spies[key] = spy;
      Object.assign(over, { [key]: spy });
    }
    const m = probeModule('probe');
    new FeatureHub(new PlayerProgress(NEW_PROGRESS), [m]).bind(gameHost(base, over));
    const h = m.host;
    if (!h) throw new Error('not bound');
    h.cash();
    h.spend(5);
    h.addXp(10);
    h.level();
    h.hour();
    h.setHour(7);
    h.heat();
    h.clearHeatIfUnseen();
    h.player();
    h.car();
    h.weapons();
    h.sound('coin');
    h.saveNow();
    h.zones();
    h.quietAt(1, 2);
    h.interiorSpotNear(1, 2, 3, 1.5);
    h.openInteriorDoors([]);
    h.ground(1, 2);
    h.dust(1, 2, 3, 0.1);
    h.setWaypoint({ x: 1, z: 2 });
    h.waypoint();
    h.fastTravel({ x: 3, z: 4 }, 'place.citadel');
    h.openPanel('probe');
    h.closePanel();
    h.notify('probe.hello', { n: 2 });
    h.peopleNear(1, 2, 3, []);
    h.greetPerson(4, 3);
    h.personAt(4, { x: 0, y: 0, z: 0 });
    h.wave(1);
    h.project(1, 2, 3, { x: 0, y: 0 });
    expect(spies.greetPerson).toHaveBeenCalledWith(4, 3);
    expect(spies.spend).toHaveBeenCalledWith(5);
    expect(spies.setHour).toHaveBeenCalledWith(7);
    expect(spies.fastTravel).toHaveBeenCalledWith({ x: 3, z: 4 }, 'place.citadel');
    expect(spies.notify).toHaveBeenCalledWith('probe.hello', { n: 2 });
    expect(Object.keys(spies)).toHaveLength(30);
    for (const [key, spy] of Object.entries(spies)) expect(spy, key).toHaveBeenCalledTimes(1);
  });

  it('asks for places in a car or while wanted only the modules that opt in', () => {
    const stall = probeModule('alpha', { place: () => ({ kind: 'stall', labelKey: 'food.invite' }) });
    const bay = probeModule('beta', {
      placeWhileDrivingOrWanted: true,
      place: (w) => (w.mode === 'drive' ? { kind: 'bay', labelKey: 'workshop.invite' } : null),
    });
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS), [stall, bay]);
    hub.bind(gameHost(base));
    hub.step(0.1, world({ mode: 'drive' }));
    expect(featureStore.getState().placeNear?.kind).toBe('bay');
    hub.step(0.1, world({ heat: 2 }));
    expect(featureStore.getState().placeNear).toBeNull();
    hub.step(0.1, world({ mode: 'drive', missionActive: true }));
    expect(featureStore.getState().placeNear).toBeNull();
  });

  it('asks a placeLast module (a street gift) only after every other module', () => {
    const gift = probeModule('alpha', { placeLast: true, place: () => ({ kind: 'gift', labelKey: 'barks.gift' }) });
    const door = probeModule('beta', { place: () => ({ kind: 'home', labelKey: 'home.inviteOwn' }) });
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS), [gift, door]);
    hub.bind(gameHost(base));
    hub.step(0.1, world());
    expect(featureStore.getState().placeNear?.kind).toBe('home');
  });

  it('calls the lifecycle hooks, places, prompts, actions, photos, start points, camera and blips', () => {
    const calls: string[] = [];
    const a = probeModule('alpha', {
      step: () => calls.push('step'),
      render: () => calls.push('render'),
      sync: () => calls.push('sync'),
      flush: () => calls.push('flush'),
      place: (w) => (w.x < 5 ? { kind: 'stall', labelKey: 'food.invite' } : null),
      usePlace: (kind) => calls.push(`use:${kind}`),
      prompt: () => ({ labelKey: 'taxi.prompt', beforeCar: true }),
      interact: () => {
        calls.push('interact');
        return true;
      },
      onAction: (act) => act === 'list',
      onPhoto: (shot) => calls.push(`photo:${shot.fovDeg}`),
      onRecord: (id, n) => calls.push(`record:${id}:${n}`),
      startPoint: () => ({ x: 10, z: 20, hour: 7 }),
      camera: (_dt: number, out: CameraPose) => {
        out.x = 1;
        return true;
      },
      blips: (out) => out.push({ x: 1, z: 2, color: '#fff', shape: 'diamond' }),
    });
    const b = probeModule('beta', {
      onAction: () => true,
      prompt: () => ({ labelKey: 'barks.greet', beforeCar: false }),
    });
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS), [a, b]);
    hub.bind(gameHost(base));
    hub.step(0.1, world());
    hub.render(0.016, 0, 0);
    expect(featureStore.getState().placeNear).toEqual({ kind: 'stall', labelKey: 'food.invite' });
    expect(hub.usePlace('stall')).toBe(true);
    hub.step(0.1, world({ x: 50 }));
    expect(featureStore.getState().placeNear).toBeNull();
    expect(hub.prompt(world(), true)?.labelKey).toBe('taxi.prompt');
    expect(hub.prompt(world(), false)?.labelKey).toBe('barks.greet');
    expect(hub.interact(world(), true)).toBe(true);
    expect(hub.action('list')).toBe(true);
    hub.onPhoto({ x: 0, y: 0, z: 0, dirX: 0, dirY: 0, dirZ: 1, fovDeg: 50, aspect: 1.6 });
    expect(hub.data.stat('photos')).toBe(1);
    expect(hub.startPoint()).toEqual({ x: 10, z: 20, hour: 7 });
    const cam: CameraPose = { x: 0, y: 0, z: 0, targetX: 0, targetY: 0, targetZ: 0, fovDeg: 55 };
    expect(hub.camera(0.016, cam)).toBe(true);
    expect(cam.x).toBe(1);
    expect(liveFeatureBlips).toEqual([{ x: 1, z: 2, color: '#fff', shape: 'diamond' }]);
    hub.beforeSave();
    hub.sync();
    expect(calls).toEqual(
      expect.arrayContaining([
        'step',
        'render',
        'use:stall',
        'interact',
        'photo:50',
        'record:photos:1',
        'flush',
        'sync',
      ]),
    );
  });

  it('lets a module write stats outright and unlocks found-count milestones', () => {
    const m = probeModule('album');
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS), [m]);
    hub.bind(gameHost(base));
    const h = m.host;
    if (!h) throw new Error('not bound');
    h.setStat('lap_r60_cs', 9123);
    h.setStat('lap_r60_cs', 8000);
    expect(h.stat('lap_r60_cs')).toBe(8000);
    h.setStat('d_b0', -5);
    expect(h.stat('d_b0')).toBe(0);
    expect(h.markFound('photo:citadel')).toBe(true);
    expect(h.foundCount('photo')).toBe(1);
    expect(hub.data.isUnlocked('album_first')).toBe(true);
  });
});

describe('save slices', () => {
  const Slice = z.object({ day: z.number().int(), tasks: z.array(z.string()).max(3) });
  const spec = { schema: Slice, initial: { day: 0, tasks: [] as string[] } };

  function boot(progress: PlayerProgress) {
    const m = probeModule('dayList', { save: spec });
    new FeatureHub(progress, [m]).bind(gameHost(base));
    const h = m.host;
    if (!h) throw new Error('not bound');
    return h;
  }

  it('round-trips a slice through the save', () => {
    const progress = new PlayerProgress(NEW_PROGRESS);
    boot(progress).setSlice({ day: 3, tasks: ['tea'] });
    const saved = FeatureSaveSchema.parse(JSON.parse(JSON.stringify(progress.extras)));
    const again = new PlayerProgress({ ...NEW_PROGRESS, extras: saved });
    expect(boot(again).slice()).toEqual({ day: 3, tasks: ['tea'] });
  });

  it('falls back to the initial value when a saved slice is damaged, keeping the rest of the save', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const extras = { stats: { teaCups: 4 }, milestones: [], found: [], slices: { dayList: { day: 'x' } } };
    const progress = new PlayerProgress({ ...NEW_PROGRESS, extras: FeatureSaveSchema.parse(extras) });
    const h = boot(progress);
    expect(h.slice()).toEqual({ day: 0, tasks: [] });
    expect(h.stat('teaCups')).toBe(4);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('refuses an invalid or oversized slice instead of saving it', () => {
    const h = boot(new PlayerProgress(NEW_PROGRESS));
    expect(() => h.setSlice({ day: 1.5, tasks: [] })).toThrow();
    expect(() => h.setSlice({ day: 1, tasks: ['x'.repeat(SLICES_MAX_CHARS)] })).toThrow();
    expect(
      FeatureSaveSchema.safeParse({ stats: {}, milestones: [], found: [], slices: { a: 'x'.repeat(SLICES_MAX_CHARS) } })
        .success,
    ).toBe(false);
  });
});

describe('feature input actions', () => {
  const key = (code: string, over: Partial<{ repeat: boolean; ctrlKey: boolean }> = {}) => ({
    code,
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: null,
    ...over,
  });

  it('maps B and J, ignoring repeats and modifiers', () => {
    expect(actionForKey(key('KeyB'))).toBe('usePlace');
    expect(actionForKey(key('KeyJ'))).toBe('list');
    expect(actionForKey(key('KeyJ', { repeat: true }))).toBeNull();
    expect(actionForKey(key('KeyB', { ctrlKey: true }))).toBeNull();
    expect(actionForKey(key('KeyK'))).toBeNull();
  });

  it('sends D-pad down and left as the same actions, only in play', () => {
    const pad = (pressed: number[]): PadSnapshot => ({
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: 0 })),
      axes: [0, 0, 0, 0],
    });
    expect(applyPad(pad([PAD.down]), [], 1 / 60, true, padControls).menu).toBe('usePlace');
    expect(applyPad(pad([PAD.left]), [], 1 / 60, true, padControls).menu).toBe('list');
    expect(applyPad(pad([PAD.down]), [], 1 / 60, false, padControls).menu).toBeNull();
    const held = Array.from({ length: 17 }, (_, i) => i === PAD.down);
    expect(applyPad(pad([PAD.down]), held, 1 / 60, true, padControls).menu).toBeNull();
  });
});

describe('feature string bundles', () => {
  const files = Object.keys(import.meta.glob('../../src/ui/features/*/strings/*.json'));

  const keysOf = (o: unknown, p = ''): string[] =>
    o && typeof o === 'object'
      ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => keysOf(v, `${p}${k}.`))
      : [p.slice(0, -1)];

  it('names every bundle <namespace>.<lng>.json, the same keys in all three languages, clashing with nothing', () => {
    expect(files.length).toBeGreaterThan(0);
    const shared = new Set(keysOf(JSON.parse(readFileSync('public/locales/en/features.json', 'utf8'))));
    const byFeature = new Map<string, Map<string, string[]>>();
    for (const f of files) {
      const parts = parseBundlePath(f.replace('../../src/ui', '..'));
      expect(parts, f).not.toBeNull();
      if (!parts) continue;
      const keys = keysOf(JSON.parse(readFileSync(f.replace('../../', ''), 'utf8'))).sort();
      if (parts.ns === 'features') for (const k of keys) expect(shared.has(k), `${f}: ${k}`).toBe(false);
      const id = `${parts.feature}/${parts.ns}`;
      const langs = byFeature.get(id) ?? new Map<string, string[]>();
      langs.set(parts.lng, keys);
      byFeature.set(id, langs);
    }
    for (const [id, langs] of byFeature) {
      expect([...langs.keys()].sort(), id).toEqual(['ar', 'ckb', 'en']);
      expect(langs.get('ckb'), id).toEqual(langs.get('en'));
      expect(langs.get('ar'), id).toEqual(langs.get('en'));
    }
  });

  it('rejects bundle names outside the convention', () => {
    expect(parseBundlePath('../features/food/strings/features.en.json')).toEqual({
      feature: 'food',
      ns: 'features',
      lng: 'en',
    });
    expect(parseBundlePath('../features/barks/strings/barks.ckb.json')?.ns).toBe('barks');
    expect(parseBundlePath('../features/food/strings/en.json')).toBeNull();
    expect(parseBundlePath('../features/food/strings/common.en.json')).toBeNull();
    expect(parseBundlePath('../features/food/strings/features.fr.json')).toBeNull();
  });
});

describe('search circle (G02)', () => {
  const view = (zoom: number): MapView => ({ cx: 0, cz: 0, zoom, rotation: 0, width: 200, height: 200 });

  it('turns world metres into radar pixels at two zoom levels and pins a ring beyond the rim', () => {
    expect(ringOnScreen(view(0.5), 0, 0, 120, 100, 6)).toEqual({ sx: 100, sy: 100, r: 60, pinned: false });
    expect(ringOnScreen(view(0.25), 0, 0, 120, 100, 6).r).toBe(30);
    expect(ringOnScreen(view(0.01), 0, 0, 120, 100, 6).r).toBe(6);
    const far = ringOnScreen(view(0.5), 1000, 0, 120, 100, 6);
    expect(far.pinned).toBe(true);
    expect(Math.hypot(far.sx - 100, far.sy - 100)).toBeLessThan(100);
    expect(far.sx).toBeGreaterThan(100);
    expect(ringOnScreen(view(0.5), 1000, 0, 120, Number.POSITIVE_INFINITY, 6).pinned).toBe(false);
  });

  it('publishes the search area while searching, shows the tip once, and draws through the overlay hook', () => {
    let heat: HeatView = { level: 2, searching: true, area: { x: 50, z: 0, radius: 120 }, escapeProgress: 0.25 };
    const m = createSearchCircle();
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS), [m]);
    hub.bind(gameHost(base, { heat: () => heat }));
    hub.step(0.1, world({ x: 300 }));
    expect(liveSearch).toMatchObject({ searching: true, x: 50, radius: 120, progress: 0.25, outside: true });
    expect(searchTip.getState().visible).toBe(true);
    expect(hub.data.hasFound(SEARCH_TIP_KEY)).toBe(true);
    const calls: string[] = [];
    const ctx = new Proxy(
      {},
      {
        get: (_t, prop) =>
          typeof prop === 'string' ? (...args: unknown[]) => calls.push(`${prop}:${args.length}`) : undefined,
        set: () => true,
      },
    ) as unknown as Ctx2D;
    const frame = { ctx, surface: 'radar' as const, view: view(0.5), rimPx: 100, now: 0, reducedMotion: true };
    const empty: MapOverlay = { id: 'empty', order: 0, draw: () => false };
    expect(drawOverlays(frame, [empty, searchOverlay])).toBe('searchCircle');
    expect(calls).toContain('arc:5');
    heat = { level: 2, searching: false, area: null, escapeProgress: 0 };
    hub.step(0.1, world());
    expect(liveSearch.searching).toBe(false);
    expect(searchTip.getState().visible).toBe(false);
    expect(drawOverlays(frame, [searchOverlay])).toBe('');
  });
});

describe('module imports', () => {
  it('no module imports the registry, which imports every module (production bundle cycle)', () => {
    const dir = 'src/game/features/modules';
    const offenders = readdirSync(dir).filter((f) =>
      /from '\.\.\/moduleRegistry'/.test(readFileSync(`${dir}/${f}`, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
