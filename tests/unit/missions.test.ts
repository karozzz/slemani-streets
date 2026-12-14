import { STORY_AVAILABLE } from '../../src/content/story';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANDMARKS } from '../../src/content/landmarks';
import {
  CAST,
  GIVERS,
  MISSIONS,
  MISSION_REACH,
  MissionSchema,
  STORY_CHAPTERS,
  speakerById,
  type Mission,
  type Target,
} from '../../src/content/missions';
import { INTERIOR_DEFS } from '../../src/content/interiors';
import {
  MissionRunner,
  isPhoneCall,
  propsAt,
  stageOf,
  stageOffset,
  stagedSpot,
  stagesAt,
  startPoint,
  type MissionWorld,
} from '../../src/game/systems/Missions';
import { flyBlockFor, travelSpawns } from '../../src/game/state/GameStore';

const job: Mission = {
  id: 'test_job',
  titleKey: 'mission.test.title',
  giver: 'g',
  minLevel: 1,
  requires: [],
  reward: { cash: 1000, xp: 100 },
  repeatable: true,
  steps: [
    { kind: 'talk', speaker: 'g', lines: ['mission.test.l1', 'mission.test.l2'] },
    { kind: 'car', objectiveKey: 'mission.test.car' },
    {
      kind: 'goto',
      target: { lat: 0, lon: 0 },
      radius: 5,
      objectiveKey: 'mission.test.go',
      vehicle: 'car',
      timeLimit: 30,
      carry: 'mission.item.box',
    },
  ],
};

/** A fight, a police escape and a taxi to pick up, with a checkpoint at the fight. */
const fight: Mission = {
  id: 'test_fight',
  titleKey: 'mission.fight.title',
  giver: 'g',
  minLevel: 1,
  requires: [],
  reward: { cash: 5000, xp: 300, weapon: 'smg' },
  repeatable: false,
  chapter: 1,
  steps: [
    { kind: 'talk', speaker: 'g', lines: ['mission.fight.l1'] },
    {
      kind: 'eliminate',
      target: { lat: 0, lon: 0 },
      radius: 15,
      count: 3,
      boss: true,
      objectiveKey: 'mission.fight.o1',
      checkpoint: true,
      retryAt: { lat: 1, lon: 2 },
    },
    { kind: 'escape', heat: 2, objectiveKey: 'mission.fight.o2' },
    { kind: 'car', objectiveKey: 'mission.fight.o3', spawn: { target: { lat: 0, lon: 0 }, livery: 'taxi' } },
  ],
};

interface WorldOpts {
  inCar?: boolean;
  target?: { x: number; y?: number; z: number } | null;
  heat?: number;
  crewAlive?: number;
  y?: number;
}

function world(x: number, z: number, o: WorldOpts = {}): MissionWorld {
  const target = o.target === undefined ? { x: 100, z: 0 } : o.target;
  return {
    x,
    y: o.y ?? 0,
    z,
    inCar: o.inCar ?? false,
    heat: o.heat ?? 0,
    crewAlive: o.crewAlive ?? 0,
    resolve: (_t: Target) => (target ? { x: target.x, y: target.y ?? 0, z: target.z } : null),
  };
}

describe('mission runner', () => {
  it('runs dialogue, waits for a car, then the drive, and pays', () => {
    const r = new MissionRunner([job]);
    expect(r.offer('g', 1)).toBe(job);
    const ev = r.start('test_job');
    expect(ev.map((e) => e.type)).toEqual(['started', 'line']);
    expect(r.dialogue?.lineKey).toBe('mission.test.l1');
    expect(r.advanceDialogue()[0]?.type).toBe('line');
    expect(r.advanceDialogue()).toEqual([]);
    expect(r.objective(null)?.textKey).toBe('mission.test.car');
    expect(r.objective(null)?.carHint).toBe(true);
    expect(r.update(0.1, world(0, 0))).toEqual([]);
    r.update(0.1, world(0, 0, { inCar: true }));
    expect(r.objective(world(0, 0, { inCar: true }))?.timeLeft).toBe(30);
    // On foot doesn't count for a car leg.
    expect(r.update(1, world(100, 0))).toEqual([]);
    const done = r.update(1, world(99, 2, { inCar: true }));
    expect(done[0]).toMatchObject({ type: 'completed', cash: 1000, xp: 100 });
    expect(r.current).toBeNull();
  });

  it('fails a timed leg, offers a retry, and pays less for a repeat', () => {
    const completed = new Set<string>();
    const r = new MissionRunner([job], (id) => completed.has(id));
    r.start('test_job');
    r.advanceDialogue();
    r.advanceDialogue();
    r.update(0.1, world(0, 0, { inCar: true }));
    const failed = r.update(31, world(0, 0, { inCar: true }));
    expect(failed.find((e) => e.type === 'failed')).toMatchObject({ reason: 'time' });
    expect(r.retryOffer?.mission.id).toBe('test_job');
    // No checkpoint reached: the retry starts over at the giver.
    expect(r.retryOffer?.step).toBe(0);
    expect(r.retryOffer?.at).toBeNull();
    r.update(MISSION_REACH.retrySeconds + 1, world(0, 0));
    expect(r.retryOffer).toBeNull();
    completed.add('test_job');
    r.start('test_job');
    r.advanceDialogue();
    r.advanceDialogue();
    r.update(0.1, world(0, 0, { inCar: true }));
    expect(r.update(0.1, world(100, 0, { inCar: true }))[0]).toMatchObject({ type: 'completed', cash: 400, xp: 40 });
  });

  it('refuses to start a finished story chapter again, but a repeatable job still starts', () => {
    const completed = new Set<string>(['test_fight', 'test_job']);
    const r = new MissionRunner([fight, job], (id) => completed.has(id));
    expect(r.start('test_fight')).toEqual([]);
    expect(r.current).toBeNull();
    expect(r.nextChapter()).toBeNull();
    expect(r.start('test_job').map((e) => e.type)).toEqual(['started', 'line']);
    expect(r.current).toBe(job);
  });

  it('refuses to start a mission whose requirements are not met', () => {
    const gated: Mission = { ...job, id: 'gated_job', requires: ['test_fight'] };
    const completed = new Set<string>();
    const r = new MissionRunner([fight, gated], (id) => completed.has(id));
    expect(r.start('gated_job')).toEqual([]);
    expect(r.current).toBeNull();
    completed.add('test_fight');
    expect(r.start('gated_job')[0]?.type).toBe('started');
  });

  it('a delayed auto-start after the chapter was finished through its giver does not replay it', () => {
    const completed = new Set<string>();
    const r = new MissionRunner([fight], (id) => completed.has(id));
    expect(r.start('test_fight')[0]?.type).toBe('started');
    completed.add('test_fight');
    r.abandon();
    expect(r.start('test_fight')).toEqual([]);
    expect(r.current).toBeNull();
  });

  it('retry still works after a failed chapter, and a probe-style start of the next chapter is allowed', () => {
    const completed = new Set<string>();
    const second: Mission = { ...fight, id: 'test_second', chapter: 2, requires: ['test_fight'] };
    const r = new MissionRunner([fight, second], (id) => completed.has(id));
    r.start('test_fight');
    r.advanceDialogue();
    r.fail('down');
    expect(r.retryOffer?.mission.id).toBe('test_fight');
    expect(r.retry()[0]).toMatchObject({ type: 'started', retry: true });
    r.abandon();
    completed.add('test_fight');
    expect(r.start('test_second')[0]?.type).toBe('started');
  });

  it('spawns the crew when the player comes near and finishes the fight when they are all down', () => {
    const r = new MissionRunner([fight]);
    r.start('test_fight');
    expect(r.advanceDialogue()).toEqual([]);
    // Too far: nobody yet.
    expect(r.update(0.1, world(100 + MISSION_REACH.crewTrigger + 5, 0))).toEqual([]);
    expect(r.objective(world(0, 0))?.enemiesLeft).toBeNull();
    const ev = r.update(0.1, world(100 + MISSION_REACH.crewTrigger - 5, 0));
    expect(ev).toEqual([
      {
        type: 'spawnCrew',
        request: { target: { lat: 0, lon: 0 }, at: { x: 100, y: 0, z: 0 }, count: 3, radius: 15, boss: true },
      },
    ]);
    // Asked once only.
    expect(r.update(0.1, world(60, 0, { crewAlive: 3 }))).toEqual([]);
    expect(r.objective(world(0, 0, { crewAlive: 2 }))?.enemiesLeft).toBe(2);
    expect(r.update(0.1, world(60, 0, { crewAlive: 1 }))).toEqual([]);
    const won = r.update(0.1, world(60, 0, { crewAlive: 0 }));
    expect(won.map((e) => e.type)).toEqual(['clearCrew', 'setHeat']);
    expect(won[1]).toEqual({ type: 'setHeat', level: 2 });
    expect(r.objective(null)?.heatGoal).toBe(true);
  });

  it('asks again when no crew member could be placed', () => {
    const r = new MissionRunner([fight]);
    r.start('test_fight');
    r.advanceDialogue();
    expect(r.update(0.1, world(90, 0))[0]?.type).toBe('spawnCrew');
    // Still nobody standing after the wait: a new request instead of an instant win.
    expect(r.update(1, world(90, 0, { crewAlive: 0 }))).toEqual([]);
    expect(r.update(1.5, world(90, 0, { crewAlive: 0 }))).toEqual([]);
    expect(r.update(0.1, world(90, 0, { crewAlive: 0 }))[0]?.type).toBe('spawnCrew');
  });

  it('waits for the player inside the room before an interior fight starts', () => {
    const room: Mission = {
      ...fight,
      id: 'room_fight',
      steps: [
        {
          kind: 'eliminate',
          target: { interior: 'depot_warehouse', spot: 'owner' },
          radius: 6,
          count: 2,
          objectiveKey: 'mission.fight.o1',
        },
      ],
    };
    const r = new MissionRunner([room]);
    r.start('room_fight');
    // Standing on the street right above the room (rooms are 40 m down): not yet.
    expect(r.update(0.1, world(100, 2, { target: { x: 100, y: -40, z: 0 }, y: 0 }))).toEqual([]);
    expect(r.update(0.1, world(100, 2, { target: { x: 100, y: -40, z: 0 }, y: -40 }))[0]?.type).toBe('spawnCrew');
  });

  it('escapes once the heat is gone, then spawns the taxi to get into', () => {
    const r = new MissionRunner([fight]);
    r.start('test_fight');
    r.advanceDialogue();
    r.update(0.1, world(90, 0));
    r.update(0.1, world(90, 0, { crewAlive: 3 }));
    r.update(0.1, world(90, 0, { crewAlive: 0 }));
    expect(r.update(5, world(90, 0, { heat: 2 }))).toEqual([]);
    const ev = r.update(0.1, world(90, 0, { heat: 0 }));
    expect(ev).toEqual([{ type: 'spawnCar', target: { lat: 0, lon: 0 }, livery: 'taxi' }]);
    expect(r.objective(world(0, 0))?.target).toEqual({ x: 100, y: 0, z: 0 });
    expect(r.update(0.1, world(90, 0, { inCar: true }))[0]).toMatchObject({ type: 'completed', cash: 5000 });
  });

  it('fails when the player is knocked out and retries from the last checkpoint', () => {
    const done = new Set<string>();
    const r = new MissionRunner([fight], (id) => done.has(id));
    r.start('test_fight');
    r.advanceDialogue();
    r.update(0.1, world(90, 0));
    r.update(0.1, world(90, 0, { crewAlive: 3 }));
    const ev = r.fail('down');
    expect(ev).toEqual([{ type: 'clearCrew' }, { type: 'failed', mission: fight, reason: 'down' }]);
    expect(r.current).toBeNull();
    // A story chapter isn't offered again while it waits for the retry… but it is still the next chapter.
    expect(r.nextChapter()).toBe(fight);
    const offer = r.retryOffer;
    expect(offer).toMatchObject({ step: 1, at: { lat: 1, lon: 2 }, inCar: false });
    const again = r.retry();
    expect(again).toEqual([{ type: 'started', mission: fight, retry: true }]);
    expect(r.currentStep?.kind).toBe('eliminate');
    // The fight starts fresh.
    expect(r.update(0.1, world(90, 0))[0]?.type).toBe('spawnCrew');
    expect(r.retryOffer).toBeNull();
    expect(r.fail('time').length).toBe(2);
    r.dismissRetry();
    expect(r.retry()).toEqual([]);
  });

  it('exposes the latest checkpoint while running, and the retry step after a failure', () => {
    const r = new MissionRunner([fight]);
    expect(r.checkpoint).toBeNull();
    r.start('test_fight');
    expect(r.checkpoint).toEqual({ mission: 'test_fight', step: 0 });
    r.advanceDialogue();
    expect(r.checkpoint).toEqual({ mission: 'test_fight', step: 1 });
    r.update(0.1, world(90, 0));
    r.update(0.1, world(90, 0, { crewAlive: 3 }));
    r.update(0.1, world(90, 0, { crewAlive: 0 }));
    expect(r.currentStep?.kind).toBe('escape');
    expect(r.checkpoint).toEqual({ mission: 'test_fight', step: 1 });
    r.fail('down');
    expect(r.checkpoint).toEqual({ mission: 'test_fight', step: 1 });
    r.dismissRetry();
    expect(r.checkpoint).toBeNull();
  });

  it('clears the failed checkpoint when the retry offer expires, and on abandon', () => {
    const r = new MissionRunner([fight]);
    r.start('test_fight');
    r.fail('down');
    r.update(MISSION_REACH.retrySeconds + 1, world(0, 0));
    expect(r.checkpoint).toBeNull();
    r.start('test_fight');
    r.abandon();
    expect(r.checkpoint).toBeNull();
    expect(r.current).toBeNull();
  });

  it('resumes at a checkpoint step and falls back to the start for anything else', () => {
    const done = new Set<string>();
    const r = new MissionRunner([fight], (id) => done.has(id));
    expect(r.resume('nope', 0)).toEqual([]);
    expect(r.resume('test_fight', 1)).toEqual([{ type: 'started', mission: fight, retry: true }]);
    expect(r.currentStep?.kind).toBe('eliminate');
    r.abandon();
    for (const bad of [2, 3, 4, -1, 1.5, Number.NaN]) {
      r.resume('test_fight', bad);
      expect(r.currentStep?.kind).toBe('talk');
      r.abandon();
    }
    expect(r.resume('test_fight', 1)).toHaveLength(1);
    expect(r.resume('test_fight', 1)).toEqual([]);
    r.abandon();
    done.add('test_fight');
    expect(r.resume('test_fight', 1)).toEqual([]);
  });

  it('only offers jobs whose requirements, level and repeat rules allow, story chapters first', () => {
    const done = new Set<string>();
    const r = new MissionRunner(MISSIONS, (id) => done.has(id));
    expect(r.offer('kak_azad', 1)).toBeNull();
    expect(r.offer('mam_rahim', 1)?.id).toBe('ch1_homecoming');
    expect(r.nextChapter()?.id).toBe('ch1_homecoming');
    done.add('ch1_homecoming');
    expect(r.offer('mam_rahim', 1)).toBeNull();
    expect(r.offer('kak_azad', 1)?.id).toBe('ch2_collectors');
    expect(r.nextChapter()?.id).toBe('ch2_collectors');
    done.add('ch2_collectors');
    expect(r.offer('kak_azad', 1)?.id).toBe('tea_delivery');
    expect(r.offer('shilan', 2)).toBeNull();
    expect(r.giversWithWork(1).has('hama_taxi')).toBe(true);
    for (const m of STORY_CHAPTERS) done.add(m.id);
    expect(r.nextChapter()).toBeNull();
    expect(r.storyComplete).toBe(true);
  });

  it('names the companion walking along on a step', () => {
    const r = new MissionRunner(MISSIONS);
    r.start('ch1_homecoming');
    expect(r.companion).toBeNull();
    r.advanceDialogue();
    r.advanceDialogue();
    r.advanceDialogue();
    expect(r.currentStep?.kind).toBe('goto');
    expect(r.companion).toBe('mam_rahim');
  });
});

const locales = Object.fromEntries(
  ['en', 'ckb', 'ar'].map((l) => [
    l,
    JSON.parse(readFileSync(`public/locales/${l}/common.json`, 'utf8')) as Record<string, unknown>,
  ]),
);

function lookup(lang: string, key: string): unknown {
  let node: unknown = locales[lang];
  for (const part of key.split('.')) {
    node = node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined;
  }
  return node;
}

/** Ground distance in metres between two lat/lon points (equirectangular, fine at city scale). */
function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const k = 111_320;
  return Math.hypot((a.lat - b.lat) * k, (a.lon - b.lon) * k * Math.cos((a.lat * Math.PI) / 180));
}

describe('mission content', () => {
  it('references real givers, speakers, interiors and spots', () => {
    const givers = new Set(GIVERS.map((g) => g.id));
    const rooms = new Map(INTERIOR_DEFS.map((i) => [i.id, new Set(i.spots.map((s) => s.name))]));
    const checkTarget = (t: Target): void => {
      if ('door' in t) expect(rooms.has(t.door)).toBe(true);
      if ('interior' in t) expect(rooms.get(t.interior)?.has(t.spot as never)).toBe(true);
    };
    for (const g of GIVERS) checkTarget(g.at);
    for (const m of MISSIONS) {
      expect(givers.has(m.giver)).toBe(true);
      for (const s of m.steps) {
        if (s.kind === 'talk') expect(s.speaker === 'player' || speakerById(s.speaker) !== undefined).toBe(true);
        if (s.kind === 'goto' || s.kind === 'eliminate') checkTarget(s.target);
        if (s.kind === 'car' && s.spawn) checkTarget(s.spawn.target);
        if (s.companion) expect(givers.has(s.companion)).toBe(true);
      }
      for (const r of m.requires) expect(MISSIONS.some((x) => x.id === r)).toBe(true);
    }
    expect(CAST.every((c) => !givers.has(c.id))).toBe(true);
  });

  it('tells the story as a chain of eight chapters, each needing the one before', () => {
    expect(STORY_CHAPTERS.map((m) => m.chapter)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    STORY_CHAPTERS.forEach((m, i) => {
      expect(m.repeatable).toBe(false);
      expect(m.requires).toEqual(i === 0 ? [] : [STORY_CHAPTERS[i - 1]?.id]);
    });
    expect(STORY_CHAPTERS[0]?.autoStart).toBe(true);
    expect(STORY_CHAPTERS[0]?.giver).toBe('mam_rahim');
    expect(STORY_CHAPTERS[0]?.reward.weapon).toBe('pistol');
    // Every chapter has at least one fight or police escape after the first.
    for (const m of STORY_CHAPTERS.slice(1)) {
      expect(m.steps.some((s) => s.kind === 'eliminate' || s.kind === 'escape')).toBe(true);
    }
    expect(() => MissionSchema.parse({ ...job, chapter: 9, repeatable: true })).toThrow();
  });

  // The fights sit in Slemani: checked against Slemani's zones only while the story ships (STORY_AVAILABLE).
  it.skipIf(!STORY_AVAILABLE)(
    'keeps every fight away from sacred places, the memorial, the bazaar core and the Newroz celebration',
    () => {
      const keepOut = [
        ...LANDMARKS.filter((l) => l.expected && l.zones.some((z) => z === 'noWeapons' || z === 'memorial')).map(
          (l) => ({
            id: l.id,
            at: l.expected as { lat: number; lon: number },
            r: 250,
          }),
        ),
        { id: 'bazaar_core', at: { lat: 35.5562, lon: 45.4418 }, r: 300 },
        { id: 'newroz_celebration', at: { lat: 35.5645, lon: 45.433 }, r: 300 },
      ];
      expect(keepOut.some((k) => k.id === 'amna_suraka')).toBe(true);
      expect(keepOut.some((k) => k.id === 'great_mosque')).toBe(true);
      for (const m of MISSIONS) {
        for (const s of m.steps) {
          if (s.kind !== 'eliminate' || !('lat' in s.target)) continue;
          for (const k of keepOut) {
            expect(metres(s.target, k.at), `${m.id} fight vs ${k.id}`).toBeGreaterThan(k.r + s.radius);
          }
        }
      }
    },
  );

  it('has every mission line, objective and title in Sorani, English and Arabic', () => {
    const keys = new Set<string>(['story.title', 'story.chapter', 'story.next', 'story.complete']);
    for (const k of ['mission.hud.enemies', 'mission.hud.heatGoal', 'mission.hud.retryKey', 'mission.hud.retryTap'])
      keys.add(k);
    for (const k of ['crew.short', 'toast.chapter', 'toast.failedDown', 'prompt.retry']) keys.add(k);
    for (const g of GIVERS) keys.add(g.nameKey);
    for (const c of CAST) keys.add(c.nameKey);
    for (const m of MISSIONS) {
      keys.add(m.titleKey);
      for (const s of m.steps) {
        if (s.kind === 'talk') s.lines.forEach((l) => keys.add(l));
        else keys.add(s.objectiveKey);
        if (s.kind === 'goto' && s.carry) keys.add(s.carry);
      }
    }
    for (const lang of ['en', 'ckb', 'ar']) {
      for (const key of keys) expect(typeof lookup(lang, key), `${lang}: ${key}`).toBe('string');
    }
  });
});

describe('speech voice choice', () => {
  it('speaks Sorani only with a Sorani voice (never Kurmanji, Persian or Arabic reading it)', async () => {
    const { pickVoice, voiceFallbacks } = await import('../../src/engine/audio/Speech');
    expect(voiceFallbacks('ckb')).toEqual(['ckb']);
    const v = (lang: string, localService = true) => ({ lang, localService, name: lang });
    expect(pickVoice([v('en-US'), v('ar-SA'), v('fa-IR')], 'ckb')).toBeNull();
    expect(pickVoice([v('ku_TR'), v('ar-SA')], 'ckb')).toBeNull();
    expect(pickVoice([v('ckb-IQ'), v('ar-SA')], 'ckb')?.lang).toBe('ckb-IQ');
    expect(pickVoice([v('en-GB', false), v('en-US')], 'en')?.lang).toBe('en-US');
    expect(pickVoice([v('en-US')], 'ckb')).toBeNull();
  });
});

describe('fly block and start points', () => {
  it('blocks flying in a mission first, then while wanted (map fast travel is never blocked)', () => {
    expect(flyBlockFor(true, 3)).toBe('mission');
    expect(flyBlockFor(true, 0)).toBe('mission');
    expect(flyBlockFor(false, 1)).toBe('heat');
    expect(flyBlockFor(false, 0)).toBeNull();
  });

  it('puts a (re)start at the step spot, in a car when the step needs one', () => {
    expect(startPoint(fight, 1)).toEqual({ at: { lat: 1, lon: 2 }, inCar: false });
    expect(startPoint(fight, 3)).toEqual({ at: null, inCar: true });
    expect(startPoint(job, 2).inCar).toBe(true);
  });

  it('fast travel never leaves a spawn waiting at the old place (resume while the city still loads)', () => {
    const boot = { car: { x: 0, z: 0 }, foot: { x: 0, z: 0 } };
    const to = { x: 2500, z: -1800 };
    expect(travelSpawns('foot', boot, to)).toEqual({ car: to, foot: to });
    expect(travelSpawns('drive', boot, to)).toEqual({ car: to, foot: null });
    // Normal play: the car is already out, so it stays where the player left it.
    expect(travelSpawns('foot', { car: null, foot: null }, to)).toEqual({ car: null, foot: to });
    expect(travelSpawns('fly', boot, to)).toBe(boot);
  });

  it('reports the checkpoint as cheap fields that match the object form', () => {
    const r = new MissionRunner([fight]);
    expect(r.checkpointMission).toBeNull();
    r.start('test_fight');
    r.advanceDialogue();
    expect([r.checkpointMission, r.checkpointStep]).toEqual(['test_fight', 1]);
    expect(r.checkpoint).toEqual({ mission: r.checkpointMission, step: r.checkpointStep });
    r.fail('down');
    expect([r.checkpointMission, r.checkpointStep]).toEqual(['test_fight', 1]);
    r.abandon();
    expect(r.checkpointMission).toBeNull();
  });

  it('abandoning mid-dialogue clears the dialogue, and the giver can start the chapter again from the top', () => {
    const r = new MissionRunner([fight]);
    r.start('test_fight');
    expect(r.dialogue).not.toBeNull();
    r.abandon();
    expect(r.dialogue).toBeNull();
    expect(r.retryOffer).toBeNull();
    expect(r.start('test_fight')[0]?.type).toBe('started');
    expect(r.currentStep?.kind).toBe('talk');
    expect(r.checkpointStep).toBe(0);
  });
});

describe('staging', () => {
  const ch8 = MISSIONS.find((m) => m.id === 'ch8_newroz');

  it('stages the family at the fire only from the walk to it', () => {
    expect(ch8).toBeDefined();
    if (!ch8) return;
    const fire = ch8.steps.findIndex((s) => s.kind === 'goto' && s.vehicle === 'foot');
    expect(stagesAt(ch8, fire - 1)).toHaveLength(0);
    expect(
      stagesAt(ch8, fire)
        .map((s) => s.who)
        .sort(),
    ).toEqual(['kak_azad', 'mam_rahim', 'pura_gulzar', 'shilan']);
    expect(stageOf(ch8, fire + 1, 'shilan')).not.toBeNull();
    expect(stageOf(ch8, fire + 1, 'hama_taxi')).toBeNull();
  });

  it('puts every talker of the finale within reach of the fire, 3 to 5 m out', () => {
    if (!ch8) return;
    for (const st of ch8.staging ?? []) {
      expect(st.distance).toBeGreaterThanOrEqual(3);
      expect(st.distance).toBeLessThanOrEqual(5);
    }
  });

  it('only stages known givers and every in-person talker is staged before it speaks', () => {
    for (const m of MISSIONS) {
      for (const st of m.staging ?? []) expect(GIVERS.some((g) => g.id === st.who)).toBe(true);
    }
    if (!ch8) return;
    ch8.steps.forEach((s, i) => {
      if (s.kind === 'talk' && s.lines[0]?.startsWith('mission.ch8_newroz.l') && i >= 11) {
        expect(stageOf(ch8, i, s.speaker)).not.toBeNull();
      }
    });
  });

  it('turns a bearing and distance into an offset (x east, z south)', () => {
    const n = stageOffset({ distance: 4, bearing: 0 });
    expect(n.x).toBeCloseTo(0);
    expect(n.z).toBeCloseTo(-4);
    const e = stageOffset({ distance: 4, bearing: 90 });
    expect(e.x).toBeCloseTo(4);
    expect(e.z).toBeCloseTo(0);
  });

  it('exposes the current stages by reference until the step changes', () => {
    if (!ch8) return;
    const r = new MissionRunner(MISSIONS);
    expect(r.staging).toHaveLength(0);
    r.start('ch8_newroz');
    expect(r.staging).toHaveLength(0);
    expect(r.staging).toBe(r.staging);
  });

  it('rejects staging that starts after the last step', () => {
    if (!ch8) return;
    const bad = MissionSchema.safeParse({ ...ch8, staging: [{ ...(ch8.staging?.[0] ?? {}), from: 99 }] });
    expect(bad.success).toBe(false);
  });
});

describe('staged speakers and mission props', () => {
  const ch8 = MISSIONS.find((m) => m.id === 'ch8_newroz');

  it('places a staged speaker at the anchor plus the offset, keeping the anchor height', () => {
    const spot = stagedSpot({ x: 100, y: 7, z: -50 }, { distance: 4, bearing: 90 });
    expect(spot.x).toBeCloseTo(104);
    expect(spot.y).toBe(7);
    expect(spot.z).toBeCloseTo(-50);
  });

  it('does not judge a speaker staged beside the player as a phone call, even if their idle spot is far', () => {
    if (!ch8) return;
    const player = { x: 100, y: 7, z: -50 };
    const stage = stageOf(ch8, 10, 'mam_rahim');
    expect(stage).not.toBeNull();
    if (!stage) return;
    const staged = stagedSpot(player, { distance: 5, bearing: stage.bearing });
    const far = { x: 4000, y: 0, z: 4000 };
    expect(isPhoneCall('mam_rahim', null, far, player, MISSION_REACH.phoneCallBeyond)).toBe(true);
    expect(isPhoneCall('mam_rahim', null, staged, player, MISSION_REACH.phoneCallBeyond)).toBe(false);
  });

  it('lights the Newroz fire from the walk to it and not before', () => {
    if (!ch8) return;
    const fire = ch8.steps.findIndex((s) => s.kind === 'goto' && s.vehicle === 'foot');
    expect(propsAt(ch8, fire - 1)).toHaveLength(0);
    expect(propsAt(ch8, fire).map((p) => p.kind)).toEqual(['bonfire']);
    expect(propsAt(ch8, ch8.steps.length - 1)).toHaveLength(1);
  });

  it('puts the fire where the family is staged', () => {
    if (!ch8) return;
    const fireAt = JSON.stringify(ch8.props?.[0]?.at);
    for (const st of ch8.staging ?? []) expect(JSON.stringify(st.at)).toBe(fireAt);
  });

  it('exposes the current props by reference until the step changes', () => {
    const r = new MissionRunner(MISSIONS);
    expect(r.props).toHaveLength(0);
    r.start('ch8_newroz');
    expect(r.props).toBe(r.props);
    expect(r.props).toHaveLength(0);
  });

  it('rejects a prop that appears after the last step', () => {
    if (!ch8) return;
    const bad = MissionSchema.safeParse({ ...ch8, props: [{ kind: 'bonfire', at: ch8.props?.[0]?.at, from: 99 }] });
    expect(bad.success).toBe(false);
  });
});
