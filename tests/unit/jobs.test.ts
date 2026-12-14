import { STREET_EVENT_TUNING } from '../../src/content/streetEvents';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FARE_LOOKS, JOB_TUNING, TAXI_AROUND_LINE_KEY, TAXI_PLACES, taxiLineKey } from '../../src/content/jobs';
import { MAP_PLACES } from '../../src/content/map';
import {
  JobDirector,
  chooseDestination,
  dropSeconds,
  expectedSeconds,
  farePay,
  fareTip,
  type JobEndReason,
  type JobPlace,
  type JobPlayer,
  type JobReadout,
  type JobSink,
  type JobStops,
} from '../../src/game/features/jobDirector';
import { mulberry32 } from '../../src/game/world/dressingPlacement';
import { StreetEventDirector, type Spot } from '../../src/game/features/streetEventDirector';

const T = JOB_TUNING;

function player(over: Partial<JobPlayer> = {}): JobPlayer {
  return {
    mode: 'drive',
    x: 0,
    y: 0,
    z: 0,
    carSpeed: 0,
    heat: 0,
    knockedOut: false,
    travelling: false,
    missionActive: false,
    indoors: false,
    ...over,
  };
}

interface Log {
  started: string[];
  guides: Array<Spot | null>;
  lines: string[];
  paid: Array<[number, number, string]>;
  runs: number;
  ended: JobEndReason[];
  readouts: JobReadout[];
}

const PLACES: JobPlace[] = [
  { id: 'near', nameKey: 'place.near', kind: 'square', x: 1000, z: 0 },
  { id: 'mosque', nameKey: 'place.mosque', kind: 'mosque', x: 800, z: 0 },
  { id: 'memorial', nameKey: 'place.memorial', kind: 'memorial', x: 900, z: 0 },
  { id: 'far', nameKey: 'place.far', kind: 'park', x: 9000, z: 0 },
];

function setup(
  opts: {
    places?: JobPlace[];
    none?: boolean;
    zones?: Array<{ x: number; z: number; radius: number }>;
    /** Pavement exists only while this returns true (default: always, unless `none`). */
    pave?: () => boolean;
    stops?: JobStops;
  } = {},
) {
  const log: Log = { started: [], guides: [], lines: [], paid: [], runs: 0, ended: [], readouts: [] };
  const sink: JobSink = {
    started: (k) => log.started.push(dir.loading ? `${k}:loading` : k),
    guide: (at) => log.guides.push(at ? { x: at.x, y: at.y, z: at.z } : null),
    line: (k) => log.lines.push(k),
    paid: (a, e, k) => log.paid.push([a, e, k]),
    runDone: () => {
      log.runs++;
    },
    ended: (r) => log.ended.push(r),
    readout: (r) => log.readouts.push({ ...r }),
  };
  const spots = {
    settled: () => true,
    inCity: () => true,
    pavement: (x: number, z: number) => (opts.none || (opts.pave && !opts.pave()) ? null : { x, y: 0, z }),
  };
  const dir = new JobDirector(spots, sink, opts.places ?? PLACES, opts.zones ?? [], mulberry32(7), opts.stops);
  return { dir, log };
}

/** Steps `seconds` in 0.1 s ticks. */
function run(dir: JobDirector, seconds: number, p: JobPlayer): void {
  for (let t = 0; t < seconds; t += 0.1) dir.step(0.1, p);
}

/** Drives a taxi shift up to a fare waiting. */
function toPickup(dir: JobDirector, p: JobPlayer): void {
  expect(dir.start('taxi', p, false)).toBeNull();
  run(dir, T.taxi.firstFare + 1, p);
  expect(dir.phase).toBe('pickup');
}

describe('pay maths', () => {
  it('grows with distance and stays on the pay step', () => {
    expect(farePay(0)).toBe(T.taxi.basePay);
    expect(farePay(2000)).toBeGreaterThan(farePay(1000));
    expect(farePay(1234) % T.taxi.payStep).toBe(0);
    expect(farePay(2000)).toBe(T.taxi.basePay + (T.taxi.perKm * 2000) / 1000);
  });

  it('tips nothing at or after the expected time and up to tipMax when quick', () => {
    const pay = farePay(1500);
    const exp = expectedSeconds(1500);
    expect(fareTip(pay, exp, 1500)).toBe(0);
    expect(fareTip(pay, exp * 2, 1500)).toBe(0);
    expect(fareTip(pay, 1, 1500)).toBe(Math.round(pay * T.taxi.tipMax));
    expect(fareTip(pay, exp * T.taxi.tipFastRatio, 1500)).toBe(Math.round(pay * T.taxi.tipMax));
    const mid = fareTip(pay, exp * 0.8, 1500);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(Math.round(pay * T.taxi.tipMax));
  });

  it('gives a delivery leg distance / pace plus grace', () => {
    expect(dropSeconds(400)).toBe(400 / T.delivery.pace + T.delivery.grace);
  });
});

describe('destination choice', () => {
  it('never picks a mosque or memorial and respects the range', () => {
    const rng = mulberry32(1);
    for (let i = 0; i < 40; i++) {
      const p = chooseDestination(PLACES, 0, 0, T.taxi.destRange, rng);
      expect(p?.id).toBe('near');
    }
    expect(chooseDestination([PLACES[1] as JobPlace, PLACES[2] as JobPlace], 0, 0, [1, 5000], rng)).toBeNull();
    expect(chooseDestination(PLACES, 0, 0, [100, 200], rng)).toBeNull();
  });

  it('has a taxi line for every allowed map place, in all languages', () => {
    for (const p of MAP_PLACES) {
      const allowed = TAXI_PLACES.some((q) => q.id === p.id);
      expect(allowed).toBe(p.kind !== 'mosque' && p.kind !== 'church' && p.kind !== 'memorial');
    }
    for (const lang of ['en', 'ckb', 'ar']) {
      const j = JSON.parse(readFileSync(`public/locales/${lang}/features.json`, 'utf8')) as {
        job: { taxi: { to: Record<string, string> } };
      };
      for (const p of TAXI_PLACES) expect(j.job.taxi.to[p.id]).toBeTruthy();
      expect(j.job.taxi.to.around).toBeTruthy();
    }
    expect(taxiLineKey('sara_square')).toBe('job.taxi.to.sara_square');
    expect(TAXI_AROUND_LINE_KEY).toBe('job.taxi.to.around');
  });

  it('uses adult looks only', () => {
    expect(FARE_LOOKS.map((l) => l.outfit).sort()).toEqual(['f_modern', 'm_formal', 'm_rank_choxa']);
  });
});

describe('taxi shift', () => {
  it('waits on foot, then spawns a fare 80-220 m away once driving', () => {
    const { dir, log } = setup();
    expect(dir.start('taxi', player({ mode: 'foot' }), false)).toBeNull();
    run(dir, 10, player({ mode: 'foot' }));
    expect(dir.phase).toBe('gap');
    expect(log.readouts[log.readouts.length - 1]?.goalKey).toBe('job.goal.needCar');
    run(dir, T.taxi.firstFare + 1, player());
    expect(dir.phase).toBe('pickup');
    const d = Math.hypot(dir.fare.x, dir.fare.z);
    expect(d).toBeGreaterThanOrEqual(T.taxi.fareSpawn[0] * 0.6);
    expect(d).toBeLessThanOrEqual(T.taxi.fareSpawn[1] + T.snapRadius);
    expect(dir.figure()?.look).toBe(dir.look);
    expect(dir.markerSpot()).toBe(dir.fare);
  });

  it('retries when no pavement is streamed in', () => {
    const { dir } = setup({ none: true });
    dir.start('taxi', player(), false);
    run(dir, 20, player());
    expect(dir.phase).toBe('gap');
    expect(dir.figure()).toBeNull();
  });

  it('needs the car stopped near the fare for a second before boarding', () => {
    const { dir, log } = setup();
    toPickup(dir, player());
    const at = (speed: number) => player({ x: dir.fare.x + 2, z: dir.fare.z, carSpeed: speed });
    run(dir, 3, at(8));
    expect(dir.phase).toBe('pickup');
    run(dir, T.taxi.holdSeconds / 2, at(0.5));
    run(dir, 0.3, at(8));
    expect(dir.phase).toBe('pickup');
    run(dir, T.taxi.holdSeconds + 0.3, at(0.5));
    expect(dir.phase).toBe('ride');
    expect(log.lines).toEqual([taxiLineKey('near')]);
    expect(log.guides[log.guides.length - 1]).not.toBeNull();
    expect(dir.figure()).toBeNull();
  });

  it('uses the fallback pavement point when no place is in range', () => {
    const { dir, log } = setup({ places: [PLACES[3] as JobPlace] });
    toPickup(dir, player());
    run(dir, 2, player({ x: dir.fare.x, z: dir.fare.z }));
    expect(dir.phase).toBe('ride');
    expect(dir.place).toBeNull();
    expect(log.lines).toEqual([TAXI_AROUND_LINE_KEY]);
    const d = Math.hypot(dir.target.x - dir.fare.x, dir.target.z - dir.fare.z);
    expect(d).toBeGreaterThanOrEqual(T.taxi.fallbackRange[0] - 1);
    expect(d).toBeLessThanOrEqual(T.taxi.fallbackRange[1] + 1);
  });

  it('pays base plus per-km and a tip when quick, then looks for the next fare', () => {
    const { dir, log } = setup();
    toPickup(dir, player());
    run(dir, 2, player({ x: dir.fare.x, z: dir.fare.z }));
    expect(dir.phase).toBe('ride');
    const t = dir.target;
    const arrive = player({ x: t.x, z: t.z });
    run(dir, 0.2, player({ x: t.x - 200, z: t.z, carSpeed: 15 }));
    run(dir, 3, arrive);
    expect(dir.phase).toBe('gap');
    const dist = Math.hypot(t.x - dir.fare.x, t.z - dir.fare.z);
    expect(log.paid).toHaveLength(1);
    const [amount, extra, kind] = log.paid[0] ?? [0, 0, ''];
    expect(kind).toBe('fare');
    expect(amount).toBe(farePay(dist));
    expect(dist).toBeGreaterThanOrEqual(T.taxi.destRange[0]);
    expect(extra).toBeGreaterThan(0);
    expect(log.guides[log.guides.length - 1]).toBeNull();
    run(dir, T.taxi.nextFare[1] + T.taxi.firstFare + 1, player());
    expect(dir.phase).toBe('pickup');
  });

  it('finishes a ride to a named place inside a quiet zone (Sara Square / the bazaar near the Great Mosque)', () => {
    const { dir, log } = setup({ zones: [{ x: 1000, z: 0, radius: 300 }] });
    toPickup(dir, player());
    run(dir, 2, player({ x: dir.fare.x, z: dir.fare.z }));
    const t = dir.target;
    run(dir, 0.2, player({ x: t.x - 100, z: t.z, carSpeed: 15 }));
    run(dir, 3, player({ x: t.x, z: t.z }));
    expect(log.paid).toHaveLength(1);
  });

  it('a destination that never sat on the pavement ignores height on arrival (slopes)', () => {
    let pave = true;
    const { dir, log } = setup({ pave: () => pave });
    toPickup(dir, player());
    run(dir, 2, player({ x: dir.fare.x, z: dir.fare.z }));
    expect(dir.phase).toBe('ride');
    pave = false;
    const t = dir.target;
    run(dir, 0.2, player({ x: t.x - 100, z: t.z, y: 2, carSpeed: 15 }));
    run(dir, 10, player({ x: t.x, z: t.z, y: 2, carSpeed: 15 }));
    run(dir, 3, player({ x: t.x, z: t.z, y: 12 }));
    expect(log.paid).toHaveLength(1);
  });

  it('never sends a delivery drop outside the city', () => {
    const log: Array<{ x: number; z: number }> = [];
    const { dir } = setup();
    const spots = (dir as unknown as { spots: { inCity: (x: number, z: number) => boolean } }).spots;
    spots.inCity = (x, z) => {
      log.push({ x, z });
      return x < 0;
    };
    expect(dir.start('delivery', player({ mode: 'foot' }), false)).toBeNull();
    expect(dir.target.x).toBeLessThanOrEqual(0);
  });

  it('pays no tip when slow', () => {
    const { dir, log } = setup();
    toPickup(dir, player());
    run(dir, 2, player({ x: dir.fare.x, z: dir.fare.z }));
    const t = dir.target;
    run(dir, expectedSeconds(1000) + 5, player({ x: t.x - 300, z: t.z, carSpeed: 8 }));
    run(dir, 2, player({ x: t.x, z: t.z }));
    expect(log.paid[0]?.[1]).toBe(0);
  });

  it('does not pay while moving or far from the destination', () => {
    const { dir, log } = setup();
    toPickup(dir, player());
    run(dir, 2, player({ x: dir.fare.x, z: dir.fare.z }));
    run(dir, 5, player({ x: dir.target.x, z: dir.target.z, carSpeed: 6 }));
    run(dir, 5, player({ x: dir.target.x + 40, z: dir.target.z, carSpeed: 0 }));
    expect(log.paid).toHaveLength(0);
    expect(dir.phase).toBe('ride');
  });

  it('lets the fare walk when the player leaves the car, unpaid', () => {
    const { dir, log } = setup();
    toPickup(dir, player());
    run(dir, 2, player({ x: dir.fare.x, z: dir.fare.z }));
    dir.step(0.1, player({ mode: 'foot', x: dir.fare.x, z: dir.fare.z }));
    expect(dir.phase).toBe('gap');
    expect(log.lines[log.lines.length - 1]).toBe('job.taxi.walkOut');
    expect(log.paid).toHaveLength(0);
    expect(log.guides[log.guides.length - 1]).toBeNull();
    expect(dir.active).toBe(true);
  });

  it('a fare nobody comes for leaves', () => {
    const { dir } = setup();
    toPickup(dir, player());
    run(dir, T.taxi.fareWaitSeconds + 2, player());
    expect(dir.phase).toBe('gap');
  });

  it('falls back to a pavement point when only the mosque and memorial are in range', () => {
    const { dir } = setup({ places: [PLACES[1] as JobPlace, PLACES[2] as JobPlace] });
    toPickup(dir, player());
    run(dir, 2, player({ x: dir.fare.x, z: dir.fare.z }));
    expect(dir.place).toBeNull();
  });
});

describe('delivery run', () => {
  const start = (dir: JobDirector) => expect(dir.start('delivery', player({ mode: 'foot' }), false)).toBeNull();

  it('first drop is 250-900 m away and guided', () => {
    const { dir, log } = setup();
    start(dir);
    expect(dir.phase).toBe('drop');
    const d = Math.hypot(dir.target.x, dir.target.z);
    expect(d).toBeGreaterThanOrEqual(T.delivery.legRange[0] - 1);
    expect(d).toBeLessThanOrEqual(T.delivery.legRange[1] + 1);
    expect(log.guides).toHaveLength(1);
  });

  it('pays each drop and the run after three, with an on-time bonus', () => {
    const { dir, log } = setup();
    start(dir);
    for (let i = 0; i < T.delivery.drops; i++) {
      expect(dir.drop).toBe(i);
      run(dir, 1, player({ mode: 'foot', x: dir.target.x, z: dir.target.z }));
    }
    expect(log.paid).toEqual(Array.from({ length: 3 }, () => [T.delivery.dropPay, T.delivery.onTimeBonus, 'drop']));
    expect(log.runs).toBe(1);
    expect(log.ended).toEqual(['done']);
    expect(dir.active).toBe(false);
  });

  it('a late drop still pays the base', () => {
    const { dir, log } = setup();
    start(dir);
    run(dir, dropSeconds(1000) + 5, player({ mode: 'foot', x: -5000, z: -5000 }));
    run(dir, 1, player({ mode: 'foot', x: dir.target.x, z: dir.target.z }));
    expect(log.paid[0]).toEqual([T.delivery.dropPay, 0, 'drop']);
    expect(dir.active).toBe(true);
  });

  it('drops from a car only when stopped', () => {
    const { dir, log } = setup();
    start(dir);
    run(dir, 1, player({ x: dir.target.x, z: dir.target.z, carSpeed: 7 }));
    expect(log.paid).toHaveLength(0);
    run(dir, 1, player({ x: dir.target.x, z: dir.target.z, carSpeed: 0.2 }));
    expect(log.paid).toHaveLength(1);
  });

  it('counts the time left in the readout', () => {
    const { dir, log } = setup();
    start(dir);
    run(dir, 5, player({ mode: 'foot', x: -3, z: 0 }));
    const r = log.readouts[log.readouts.length - 1];
    expect(r?.goalKey).toBe('job.goal.drop');
    expect(r?.total).toBe(3);
    expect(r?.timeLeft ?? 0).toBeGreaterThan(0);
  });

  it('snaps a far drop to pavement once streamed in, moving the guide', () => {
    const { dir, log } = setup();
    start(dir);
    const before = log.guides.length;
    run(dir, 2, player({ mode: 'foot', x: dir.target.x - 100, z: dir.target.z }));
    expect(dir.target.snapped).toBe(true);
    expect(log.guides.length).toBeGreaterThan(before);
  });
});

describe('cancel and start rules', () => {
  const cases: Array<[string, Partial<JobPlayer>, JobEndReason]> = [
    ['a mission starts', { missionActive: true }, 'mission'],
    ['the player is wanted', { heat: 1 }, 'heat'],
    ['the player is knocked out', { knockedOut: true }, 'down'],
    ['fast travel', { travelling: true }, 'travel'],
  ];
  for (const kind of ['taxi', 'delivery'] as const) {
    for (const [name, over, reason] of cases) {
      it(`ends a ${kind} job when ${name}`, () => {
        const { dir, log } = setup();
        dir.start(kind, player({ mode: kind === 'taxi' ? 'drive' : 'foot' }), false);
        dir.step(0.1, player(over));
        expect(dir.active).toBe(false);
        expect(log.ended).toEqual([reason]);
        expect(log.guides[log.guides.length - 1]).toBeNull();
      });
    }
  }

  it('refuses to start when blocked, with the reason', () => {
    const { dir, log } = setup();
    expect(dir.start('taxi', player({ missionActive: true }), false)).toBe('mission');
    expect(dir.start('taxi', player({ heat: 2 }), false)).toBe('heat');
    expect(dir.start('taxi', player({ knockedOut: true }), false)).toBe('down');
    expect(dir.start('taxi', player({ travelling: true }), false)).toBe('travel');
    expect(dir.start('taxi', player({ indoors: true }), false)).toBe('indoors');
    expect(dir.start('delivery', player(), true)).toBe('errand');
    expect(dir.start('taxi', player({ raceActive: true }), false)).toBe('race');
    expect(dir.active).toBe(false);
    expect(log.started).toEqual([]);
  });

  it('starting another job ends the first one silently', () => {
    const { dir, log } = setup();
    dir.start('taxi', player(), false);
    dir.start('delivery', player({ mode: 'foot' }), false);
    expect(log.ended).toEqual(['sync']);
    expect(dir.kind).toBe('delivery');
  });

  it('the user can end a job, and ending an idle director does nothing', () => {
    const { dir, log } = setup();
    dir.end('user');
    expect(log.ended).toEqual([]);
    dir.start('taxi', player(), false);
    dir.end('user');
    expect(log.ended).toEqual(['user']);
    expect(dir.phase).toBe('idle');
  });
});

describe('job locale keys', () => {
  it('has identical job key sets in all three languages', () => {
    const load = (lang: string): string[] => {
      const j = JSON.parse(readFileSync(`public/locales/${lang}/features.json`, 'utf8')) as Record<string, unknown>;
      const out: string[] = [];
      const walk = (o: unknown, path: string): void => {
        if (o !== null && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
        else out.push(path);
      };
      walk(j.job, 'job');
      walk((j.phone as { app: { jobs: string } }).app.jobs, 'phone.app.jobs');
      return out.sort();
    };
    const en = load('en');
    expect(en.length).toBeGreaterThan(30);
    expect(load('ckb')).toEqual(en);
    expect(load('ar')).toEqual(en);
  });
});

describe('street events while a job runs', () => {
  it('are not eligible with a job active', () => {
    const events = new StreetEventDirector(
      { settled: () => true, pavement: () => null },
      {
        say: () => undefined,
        teaServed: () => undefined,
        errandStarted: () => undefined,
        errandDone: () => undefined,
        errandEnded: () => undefined,
        objective: () => undefined,
      },
      [],
      mulberry32(3),
    );
    const foot = player({ mode: 'foot' });
    expect(events.eligible(foot)).toBe(true);
    expect(events.eligible({ ...foot, jobActive: true })).toBe(false);
  });
});

describe('tea tray, bread round and guest ride', () => {
  it('tea drops count on foot only and pay the tea rates; bread runs four drops', () => {
    const { dir, log } = setup();
    expect(dir.start('tea', player({ mode: 'foot' }), false)).toBeNull();
    const d = Math.hypot(dir.target.x, dir.target.z);
    expect(d).toBeLessThanOrEqual(T.tea.legRange[1] + 1);
    run(dir, 2, player({ mode: 'drive', x: dir.target.x, z: dir.target.z }));
    expect(log.paid).toEqual([]);
    expect(log.readouts.at(-1)?.goalKey).toBe('job.goal.onFoot');
    for (let i = 0; i < T.tea.drops; i++) run(dir, 1, player({ mode: 'foot', x: dir.target.x, z: dir.target.z }));
    expect(log.paid[0]).toEqual([T.tea.dropPay, T.tea.onTimeBonus, 'drop']);
    expect(log.runs).toBe(1);
    const b = setup();
    b.dir.start('bread', player({ mode: 'foot' }), false);
    for (let i = 0; i < T.bread.drops; i++)
      run(b.dir, 1, player({ mode: 'foot', x: b.dir.target.x, z: b.dir.target.z }));
    expect(b.log.paid).toHaveLength(T.bread.drops);
    expect(b.log.ended).toEqual(['done']);
  });

  it('takes tea to real stops off the quiet zones and loads bread at the nearest bakery first', () => {
    const stops: JobStops = {
      drops: [
        { x: 300, z: 0 },
        { x: 0, z: 2000 },
        { x: -300, z: 0 },
        { x: 0, z: 300 },
      ],
      bakeries: [
        { x: 0, z: -400 },
        { x: 0, z: -900 },
        { x: 500, z: 500 },
      ],
    };
    const zones = [{ x: -300, z: 0, radius: 50 }];
    const tea = setup({ stops, zones });
    tea.dir.start('tea', player({ mode: 'foot' }), false);
    // In range (60–650 m), outside the zone: (300, 0) or (0, 300).
    expect([300, 0]).toContain(tea.dir.target.x);
    expect(Math.hypot(tea.dir.target.x, tea.dir.target.z)).toBe(300);
    const b = setup({ stops, zones: [{ x: 0, z: -400, radius: 50 }] });
    b.dir.start('bread', player({ mode: 'foot' }), false);
    expect(b.dir.loading).toBe(true);
    expect(b.log.started).toEqual(['bread:loading']);
    expect([b.dir.target.x, b.dir.target.z]).toEqual([500, 500]);
    b.dir.step(0.1, player({ mode: 'foot' }));
    expect(b.log.readouts.at(-1)?.goalKey).toBe('job.goal.bakery');
    run(b.dir, 1, player({ mode: 'foot', x: 500, z: 500 }));
    expect(b.dir.loading).toBe(false);
    expect(b.log.paid).toEqual([]);
    expect(b.log.lines).toContain('job.bread.loaded');
  });

  it('drives one guest to a landmark only, pays more than a fare, then ends', () => {
    const places: JobPlace[] = [
      ...PLACES,
      { id: 'grand_bazaar', nameKey: 'place.grand_bazaar', kind: 'square', x: 1500, z: 0 },
    ];
    const { dir, log } = setup({ places });
    expect(dir.start('guest', player(), false)).toBeNull();
    run(dir, T.taxi.firstFare + 1, player());
    expect(dir.phase).toBe('pickup');
    const atFare = player({ x: dir.fare.x, z: dir.fare.z });
    for (let i = 0; i < 100 && dir.phase === 'pickup'; i++) dir.step(0.1, atFare);
    // The chip must say "to the place" on the very step the guest boards, not "pick up your guest".
    expect(log.readouts.at(-1)?.goalKey).toBe('job.goal.toPlace');
    expect(dir.place?.id).toBe('grand_bazaar');
    const dist = Math.hypot(dir.target.x - dir.fare.x, dir.target.z - dir.fare.z);
    run(dir, 3, player({ x: dir.target.x, z: dir.target.z }));
    expect(log.paid[0]?.[0]).toBe(Math.round((farePay(dist) * T.guest.payFactor) / T.taxi.payStep) * T.taxi.payStep);
    expect(log.runs).toBe(1);
    expect(log.ended).toEqual(['done']);
  });

  it('never starts a job inside a quiet zone', () => {
    const { dir } = setup({ zones: [{ x: 0, z: 0, radius: 100 }] });
    expect(dir.start('taxi', player(), false)).toBe('quiet');
    expect(dir.start('taxi', player({ x: 300 }), false)).toBeNull();
    // The drop-off margin (quietMargin) around the protected circle does not block starting a job.
    expect(dir.start('taxi', player({ x: 100 - STREET_EVENT_TUNING.quietMargin + 1 }), false)).toBeNull();
  });
});
