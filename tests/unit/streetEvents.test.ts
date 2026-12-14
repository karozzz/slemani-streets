import { gameHost } from './helpers/gameHost';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { NEW_PROGRESS } from '../../src/content/character';
import { EVENT_KINDS, STREET_EVENT_KINDS, STREET_EVENT_TUNING } from '../../src/content/streetEvents';
import { LANDMARKS } from '../../src/content/landmarks';
import { makeProjection } from '../../src/engine/geo/projection';
import { StreetEvents } from '../../src/game/features/StreetEvents';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import type { FeatureHost } from '../../src/game/features/host';
import {
  StreetEventDirector,
  type EventPlayer,
  type EventSink,
  type Spot,
} from '../../src/game/features/streetEventDirector';
import { gameCommands, gameStore } from '../../src/game/state/GameStore';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { mulberry32 } from '../../src/game/world/dressingPlacement';

const T = STREET_EVENT_TUNING;

function player(over: Partial<EventPlayer> = {}): EventPlayer {
  return {
    mode: 'foot',
    x: 0,
    y: 0,
    z: 0,
    heat: 0,
    knockedOut: false,
    travelling: false,
    missionActive: false,
    indoors: false,
    ...over,
  };
}

interface Log {
  said: Array<[string | null, string]>;
  tea: number;
  started: Spot[];
  done: number[];
  ended: number;
  goals: Array<[string | null, number]>;
}

function sinkWithLog(): { sink: EventSink; log: Log } {
  const log: Log = { said: [], tea: 0, started: [], done: [], ended: 0, goals: [] };
  const sink: EventSink = {
    say: (n, l) => log.said.push([n, l]),
    teaServed: () => {
      log.tea++;
    },
    errandStarted: (at) => log.started.push({ ...at }),
    errandDone: (r) => log.done.push(r),
    errandEnded: () => {
      log.ended++;
    },
    objective: (g, d) => log.goals.push([g, d]),
  };
  return { sink, log };
}

/** Pavement wherever asked (unless `none`), at ground height 0. */
function director(opts: { zones?: Array<{ x: number; z: number; radius: number }>; none?: boolean } = {}) {
  const { sink, log } = sinkWithLog();
  const spots = {
    pavement: (x: number, z: number): Spot | null => (opts.none ? null : { x, y: 0, z }),
    settled: () => true,
    inCity: () => true,
  };
  const d = new StreetEventDirector(spots, sink, opts.zones ?? [], mulberry32(7));
  return { d, log };
}

/** Steps in 0.5 s slices; stops early when `until` holds. */
function run(d: StreetEventDirector, seconds: number, p: EventPlayer, until?: () => boolean): number {
  let t = 0;
  while (t < seconds) {
    d.step(0.5, p);
    t += 0.5;
    if (until?.()) break;
  }
  return t;
}

describe('street event content', () => {
  it('keeps the fixed numbers', () => {
    expect(T.firstDelay).toBe(60);
    expect(T.cooldown).toEqual([120, 200]);
    expect(T.reward).toBe(150);
    expect(T.reach).toBe(2.2);
  });

  it('is quiet at every no-weapon landmark, including the hand-modelled places of worship and remembrance', () => {
    const projection = makeProjection({ lat: 35.5569, lon: 45.4431 });
    const host = {
      root: new Group(),
      humanMaterial: new MeshBasicMaterial(),
      toWorld: (lat: number, lon: number) => projection.toLocal(lat, lon),
      pavement: () => null,
      settled: () => false,
    } as unknown as FeatureHost;
    const events = new StreetEvents(host, () => undefined, 1);
    const protectedIds = LANDMARKS.filter(
      (l) => l.expected && l.zones.some((f) => f === 'noWeapons' || f === 'sacred' || f === 'memorial'),
    ).map((l) => l.id);
    for (const id of ['great_mosque', 'amna_suraka']) {
      expect(protectedIds).toContain(id);
    }
    for (const l of LANDMARKS) {
      if (!l.expected || !protectedIds.includes(l.id)) continue;
      const c = projection.toLocal(l.expected.lat, l.expected.lon);
      const r = l.zoneRadius ?? 70;
      // The centre and the whole protected circle are quiet.
      expect(events.director.inZone(c.x, c.z), l.id).toBe(true);
      expect(events.director.inZone(c.x + r, c.z), l.id).toBe(true);
    }
    events.dispose();
  });

  it('has every key in all three languages, with identical key sets', () => {
    const load = (lang: string): Record<string, unknown> =>
      JSON.parse(readFileSync(`public/locales/${lang}/features.json`, 'utf8')) as Record<string, unknown>;
    const flat = (o: unknown, prefix: string, out: string[]): string[] => {
      if (typeof o === 'string') out.push(prefix);
      else if (o && typeof o === 'object')
        for (const [k, v] of Object.entries(o)) flat(v, prefix ? `${prefix}.${k}` : k, out);
      return out;
    };
    const en = flat(load('en').event, 'event', []).sort();
    expect(flat(load('ckb').event, 'event', []).sort()).toEqual(en);
    expect(flat(load('ar').event, 'event', []).sort()).toEqual(en);
    const used = new Set<string>(['event.gaveUp', 'event.distance']);
    for (const kind of STREET_EVENT_KINDS) {
      const k = EVENT_KINDS[kind];
      for (const key of [k.firstNameKey, k.recipientNameKey, k.contactLineKey, k.goalKey, k.thanksLineKey])
        if (key) used.add(key);
    }
    for (const key of used) expect(en).toContain(key);
  });
});

describe('street event scheduler', () => {
  it('starts the first event after 60 s of eligible roaming, not before', () => {
    const { d } = director();
    run(d, 59, player());
    expect(d.phase).toBe('wait');
    run(d, 2, player());
    expect(d.phase).toBe('seek');
    const k = d.kind;
    expect(k).not.toBeNull();
  });

  it.each([
    ['in a car', { mode: 'drive' as const }],
    ['during a mission', { missionActive: true }],
    ['with heat', { heat: 1 }],
    ['knocked out', { knockedOut: true }],
    ['fast travelling', { travelling: true }],
    ['indoors', { indoors: true }],
  ])('never starts %s', (_name, over) => {
    const { d } = director();
    run(d, 2000, player(over));
    expect(d.phase).toBe('wait');
  });

  it('counts only eligible time towards the first event', () => {
    const { d } = director();
    run(d, 500, player({ heat: 2 }));
    run(d, 59, player());
    expect(d.phase).toBe('wait');
    run(d, 2, player());
    expect(d.phase).toBe('seek');
  });

  it('keeps away from the quiet zones, in both directions', () => {
    const zone = { x: 0, z: 0, radius: 300 };
    const quiet = director({ zones: [zone] });
    run(quiet.d, 2000, player({ x: 100, z: 50 }));
    expect(quiet.d.phase).toBe('wait');
    expect(quiet.d.inZone(299, 0)).toBe(true);
    expect(quiet.d.inZone(301, 0)).toBe(false);
    // Outside the zone, but every pavement near the player lies inside it: nothing spawns.
    const edge = director({ zones: [{ x: 330, z: 0, radius: 300 }] });
    run(edge.d, 2000, player({ x: 0, z: 0 }));
    expect(edge.d.phase === 'wait' || edge.d.phase === 'seek').toBe(true);
    if (edge.d.phase === 'seek') expect(edge.d.inZone(edge.d.first.x, edge.d.first.z)).toBe(false);
  });

  it('gives up quietly when no pavement is found, then tries again', () => {
    const { d, log } = director({ none: true });
    run(d, 400, player());
    expect(d.phase).toBe('wait');
    expect(log.said).toEqual([]);
  });

  it('puts the first figure 25 to 45 m away and runs one event at a time with a 120 to 200 s cooldown', () => {
    const { d } = director();
    const p = player();
    run(d, 61, p);
    const away = Math.hypot(d.first.x, d.first.z);
    expect(away).toBeGreaterThan(T.nearSpawn[0] * 0.6);
    expect(away).toBeLessThanOrEqual(T.nearSpawn[1] + 0.01);
    // The seek times out when ignored (player stands still far from it).
    const waited = run(d, T.seekSeconds + 5, p, () => d.phase === 'wait');
    expect(waited).toBeGreaterThan(0);
    expect(d.phase).toBe('wait');
    const first = d.kind;
    expect(first).toBeNull();
    const cool = run(d, 400, p, () => d.phase !== 'wait');
    expect(cool).toBeGreaterThanOrEqual(T.cooldown[0] - 1);
    expect(cool).toBeLessThanOrEqual(T.cooldown[1] + 1);
  });

  it('cancels an unanswered offer when the player drives off or wanders away', () => {
    const { d } = director();
    d.force('tea_elder', player());
    expect(d.phase).toBe('seek');
    d.step(0.5, player({ mode: 'drive' }));
    expect(d.phase).toBe('wait');
    d.force('tea_elder', player());
    d.step(0.5, player({ x: 500 }));
    expect(d.phase).toBe('wait');
  });
});

describe('tea from an elder', () => {
  it('serves tea once on contact, shows the elder for 8 s, then ends', () => {
    const { d, log } = director();
    expect(d.force('tea_elder', player())).toBe(true);
    expect(d.figure('elder')).toBe(d.first);
    expect(d.figure('shopkeeper')).toBeNull();
    expect(d.markerSpot()).toBe(d.first);
    d.step(0.5, player({ x: d.first.x + 3, z: d.first.z }));
    expect(log.tea).toBe(0);
    d.step(0.5, player({ x: d.first.x + 2, z: d.first.z }));
    expect(log.tea).toBe(1);
    expect(log.said[0]).toEqual(['event.name.mam_hasan', 'event.line.tea']);
    expect(d.phase).toBe('linger');
    expect(d.markerSpot()).toBeNull();
    d.step(1, player({ x: d.first.x + 2, z: d.first.z }));
    expect(log.tea).toBe(1);
    run(d, 8, player({ x: d.first.x + 2, z: d.first.z }));
    expect(d.phase).toBe('wait');
    expect(d.figure('elder')).toBeNull();
  });
});

describe('errands', () => {
  it('lost wallet: pick up, guide to the owner 120 to 250 m away, pay 150 once on foot', () => {
    const { d, log } = director();
    d.force('lost_wallet', player());
    expect(d.wallet()).toBe(d.first);
    expect(d.figure('elder')).toBeNull();
    d.step(0.5, player({ x: d.first.x + 5, z: d.first.z }));
    expect(d.phase).toBe('seek');
    const at = { x: d.first.x + 1, z: d.first.z };
    d.step(0.5, player(at));
    expect(d.phase).toBe('carry');
    expect(d.wallet()).toBeNull();
    expect(log.started).toHaveLength(1);
    const goal = log.started[0] as Spot;
    const dist = Math.hypot(goal.x - at.x, goal.z - at.z);
    expect(dist).toBeGreaterThan(T.errandSpawn[0] * 0.6);
    expect(dist).toBeLessThanOrEqual(T.errandSpawn[1] + 1);
    expect(d.figure('elder')).toBe(d.target);
    // Driving up does not hand it over.
    d.step(0.5, player({ mode: 'drive', x: goal.x, z: goal.z }));
    expect(log.done).toEqual([]);
    d.step(0.5, player({ x: goal.x + 1, z: goal.z }));
    expect(log.done).toEqual([150]);
    expect(log.said.at(-1)).toEqual(['event.name.kak_dara', 'event.line.walletThanks']);
    expect(d.phase).toBe('linger');
    run(d, 9, player({ x: goal.x + 1, z: goal.z }));
    expect(d.phase).toBe('wait');
    expect(log.done).toEqual([150]);
  });

  it('parcel: the shopkeeper asks, the neighbour is an elder', () => {
    const { d, log } = director();
    d.force('neighbour_parcel', player());
    expect(d.figure('shopkeeper')).toBe(d.first);
    expect(d.figure('elder')).toBeNull();
    d.step(0.5, player({ x: d.first.x + 1, z: d.first.z }));
    expect(log.said[0]).toEqual(['event.name.pura_shilan', 'event.line.parcelAsk']);
    expect(d.phase).toBe('carry');
    expect(d.figure('shopkeeper')).toBeNull();
    expect(d.figure('elder')).toBe(d.target);
  });

  it('reports the distance at most twice a second', () => {
    const { d, log } = director();
    d.force('lost_wallet', player());
    d.step(0.1, player({ x: d.first.x, z: d.first.z }));
    const before = log.goals.length;
    for (let i = 0; i < 100; i++) d.step(0.05, player({ x: d.first.x + 5, z: d.first.z }));
    const reports = log.goals.length - before;
    expect(reports).toBeGreaterThan(0);
    expect(reports).toBeLessThanOrEqual(Math.ceil(5 / T.reportSeconds) + 1);
    expect(log.goals.at(-1)?.[0]).toBe('event.goal.wallet');
  });

  it('gives up after four minutes, with a notice and the guide dropped', () => {
    const { d, log } = director();
    d.force('lost_wallet', player());
    d.step(0.5, player({ x: d.first.x, z: d.first.z }));
    const goal = log.started[0] as Spot;
    const stay = player({ x: goal.x - 50, z: goal.z });
    run(d, T.errandSeconds + 5, stay, () => d.phase === 'wait');
    expect(d.phase).toBe('wait');
    expect(log.said.at(-1)).toEqual([null, 'event.gaveUp']);
    expect(log.ended).toBe(1);
    expect(log.done).toEqual([]);
    expect(log.goals.at(-1)).toEqual([null, 0]);
  });

  it('gives up when the player is over 400 m from the person', () => {
    const { d, log } = director();
    d.force('neighbour_parcel', player());
    d.step(0.5, player({ x: d.first.x, z: d.first.z }));
    const goal = log.started[0] as Spot;
    d.step(0.5, player({ x: goal.x + 450, z: goal.z }));
    expect(d.phase).toBe('wait');
    expect(log.said.at(-1)).toEqual([null, 'event.gaveUp']);
    expect(log.ended).toBe(1);
  });

  it('drops an errand silently when a mission starts', () => {
    const { d, log } = director();
    d.force('lost_wallet', player());
    d.step(0.5, player({ x: d.first.x, z: d.first.z }));
    d.step(0.5, player({ x: d.first.x, z: d.first.z, missionActive: true }));
    expect(d.phase).toBe('wait');
    expect(log.ended).toBe(1);
    expect(log.said).toEqual([]);
  });

  it('starts the next event only after the cooldown', () => {
    const { d, log } = director();
    d.force('lost_wallet', player());
    d.step(0.5, player({ x: d.first.x, z: d.first.z }));
    const goal = log.started[0] as Spot;
    d.step(0.5, player({ x: goal.x, z: goal.z }));
    const p = player({ x: goal.x, z: goal.z });
    run(d, 9, p);
    expect(d.phase).toBe('wait');
    run(d, T.cooldown[0] - 10, p);
    expect(d.phase).toBe('wait');
    run(d, T.cooldown[1] + 5, p, () => d.phase !== 'wait');
    expect(d.phase).toBe('seek');
  });
});

describe('street events through the feature hub', () => {
  beforeEach(() => {
    gameCommands.setWaypoint = (p) => gameStore.setState({ waypoint: p });
    gameStore.setState({ waypoint: null });
  });

  function setup() {
    const cash: number[] = [];
    const host: FeatureHost = {
      root: new Group(),
      humanMaterial: new MeshBasicMaterial(),
      toGeo: (x, z) => ({ lat: x, lon: z }),
      toWorld: () => ({ x: 9000, z: 9000 }),
      pavement: (x, z) => ({ x, y: 0, z }),
      settled: () => true,
      inCity: () => true,
      needs: () => ({ health: 50, maxHealth: 100, armor: 0, maxArmor: 100 }),
      heal: () => undefined,
      addArmor: () => undefined,
      addCash: (n) => cash.push(n),
    };
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS));
    hub.bind(gameHost(host));
    const w: FeatureWorld = {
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
    };
    return { hub, host, w, cash };
  }

  it('walks a lost wallet home: waypoint set, +150, streetHelp 1, waypoint cleared', () => {
    const { hub, w, cash } = setup();
    expect(hub.forceEvent('lost_wallet')).toBe(false);
    hub.step(0.1, w);
    expect(hub.forceEvent('lost_wallet')).toBe(true);
    const probe = hub.eventProbe;
    expect(probe.kind).toBe('lost_wallet');
    expect(probe.phase).toBe('seek');
    const first = probe.first;
    if (!first) throw new Error('no wallet');
    const at = { ...w, x: first.lat, z: first.lon };
    hub.step(0.1, at);
    const carry = hub.eventProbe;
    expect(carry.phase).toBe('carry');
    const goal = carry.target;
    if (!goal) throw new Error('no owner');
    expect(gameStore.getState().waypoint).toEqual({ x: goal.lat, z: goal.lon });
    hub.step(0.6, { ...at, x: goal.lat + 1, z: goal.lon });
    expect(cash).toEqual([150]);
    expect(hub.data.stat('streetHelp')).toBe(1);
    expect(hub.data.stat('teaCups')).toBe(0);
    expect(gameStore.getState().waypoint).toBeNull();
  });

  it('leaves a waypoint the player set themselves alone', () => {
    const { hub, w } = setup();
    hub.step(0.1, w);
    hub.forceEvent('neighbour_parcel');
    const first = hub.eventProbe.first;
    if (!first) throw new Error('no shopkeeper');
    hub.step(0.1, { ...w, x: first.lat, z: first.lon });
    const own = { x: 5, z: 6 };
    gameStore.setState({ waypoint: own });
    hub.step(0.1, { ...w, x: first.lat, z: first.lon, missionActive: true });
    expect(hub.eventProbe.phase).toBe('wait');
    expect(gameStore.getState().waypoint).toBe(own);
  });

  it('tea heals, counts a cup and not a good deed', () => {
    const { hub, w } = setup();
    hub.step(0.1, w);
    hub.forceEvent('tea_elder');
    const first = hub.eventProbe.first;
    if (!first) throw new Error('no elder');
    hub.step(0.1, { ...w, x: first.lat, z: first.lon });
    expect(hub.data.stat('teaCups')).toBe(1);
    expect(hub.data.stat('streetHelp')).toBe(0);
  });
});
