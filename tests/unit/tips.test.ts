import { describe, expect, it, vi } from 'vitest';
import { FACT_KEYS, TIP_TIMING, TIPS, TipSchema } from '../../src/content/frontDoor';
import {
  loadDoneTips,
  newProgress,
  nextTip,
  saveDoneTips,
  tipCompleted,
  tipDevice,
  tipsDisabledByUrl,
  LEGACY_TIPS_KEY,
  promptNear,
  replayTips,
  TIPS_REPLAY_EVENT,
  tipsProfileId,
  tipsStorageKey,
  type TipSample,
} from '../../src/ui/onboarding/tips/logic';
import en from '../../public/locales/en/common.json';
import ckb from '../../public/locales/ckb/common.json';
import ar from '../../public/locales/ar/common.json';

const none = new Set<string>();

function memory(initial?: string, key = tipsStorageKey('guest')) {
  const values = new Map<string, string>(initial === undefined ? [] : [[key, initial]]);
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
    values,
  };
}

const sample = (over: Partial<TipSample>): TipSample => ({
  mode: 'foot',
  speed: 0,
  mapOpen: false,
  talking: false,
  aiming: false,
  lookPixels: 0,
  greets: 0,
  jobsApp: 0,
  racesApp: 0,
  racing: false,
  ...over,
});

describe('nextTip', () => {
  it('gives the first undone tip of the mode', () => {
    expect(nextTip(TIPS, { mode: 'foot', device: 'keyboard', done: none, busy: false, near: null })?.id).toBe('move');
    expect(
      nextTip(TIPS, { mode: 'foot', device: 'keyboard', done: new Set(['move', 'look']), busy: false, near: null })?.id,
    ).toBe('sprint');
  });
  it('matches the mode', () => {
    expect(nextTip(TIPS, { mode: 'drive', device: 'touch', done: none, busy: false, near: null })?.id).toBe('drive');
    expect(nextTip(TIPS, { mode: 'fly', device: 'keyboard', done: none, busy: false, near: null })).toBeNull();
  });
  it('waits while busy and when everything is done', () => {
    expect(nextTip(TIPS, { mode: 'foot', device: 'keyboard', done: none, busy: true, near: null })).toBeNull();
    const all = new Set(TIPS.map((t) => t.id));
    expect(nextTip(TIPS, { mode: 'foot', device: 'touch', done: all, busy: false, near: null })).toBeNull();
  });
  it('shows a gamepad player the keyboard wording', () => {
    expect(tipDevice('gamepad')).toBe('keyboard');
    expect(nextTip(TIPS, { mode: 'foot', device: 'gamepad', done: none, busy: false, near: null })?.id).toBe('move');
  });
  it('skips tips that lack the device', () => {
    const only = [TipSchema.parse({ id: 'k', context: 'foot', devices: ['keyboard'], done: 'move' })];
    expect(nextTip(only, { mode: 'foot', device: 'touch', done: none, busy: false, near: null })).toBeNull();
  });
});

describe('tipCompleted', () => {
  it('needs the player to keep walking for the hold time', () => {
    const p = newProgress();
    expect(tipCompleted('move', p, sample({ speed: 2 }), 0.5)).toBe(false);
    expect(tipCompleted('move', p, sample({ speed: 2 }), TIP_TIMING.moveHold)).toBe(true);
    const q = newProgress();
    tipCompleted('move', q, sample({ speed: 2 }), 0.6);
    tipCompleted('move', q, sample({ speed: 0 }), 0.6);
    expect(tipCompleted('move', q, sample({ speed: 2 }), 0.6)).toBe(false);
  });
  it('completes the other actions', () => {
    const p = newProgress();
    expect(tipCompleted('look', p, sample({ lookPixels: TIP_TIMING.lookPixels - 1 }), 0.1)).toBe(false);
    expect(tipCompleted('look', p, sample({ lookPixels: TIP_TIMING.lookPixels }), 0.1)).toBe(true);
    expect(tipCompleted('sprint', p, sample({ speed: TIP_TIMING.sprintSpeed + 1 }), 0.1)).toBe(true);
    expect(tipCompleted('sprint', p, sample({ speed: 2 }), 0.1)).toBe(false);
    expect(tipCompleted('enterCar', p, sample({ mode: 'drive' }), 0.1)).toBe(true);
    expect(tipCompleted('map', p, sample({ mapOpen: true }), 0.1)).toBe(true);
    expect(tipCompleted('talk', p, sample({ talking: true }), 0.1)).toBe(true);
    expect(tipCompleted('drive', p, sample({ mode: 'drive', speed: 3 }), 0.1)).toBe(false);
    expect(tipCompleted('drive', p, sample({ mode: 'drive', speed: 9 }), 0.1)).toBe(true);
  });
});

describe('done tips storage', () => {
  it('round-trips', () => {
    const store = memory();
    saveDoneTips('guest', new Set(['move', 'map']), store);
    expect(loadDoneTips('guest', store)).toEqual(new Set(['move', 'map']));
  });
  it('resets on corrupted or foreign values', () => {
    expect(loadDoneTips('guest', memory('{not json'))).toEqual(new Set());
    expect(loadDoneTips('guest', memory('{"a":1}'))).toEqual(new Set());
    expect(loadDoneTips('guest', memory('["move",3,null]'))).toEqual(new Set(['move']));
    expect(loadDoneTips('guest', null)).toEqual(new Set());
  });
  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => undefined,
    };
    expect(loadDoneTips('guest', broken)).toEqual(new Set());
    expect(() => saveDoneTips('guest', new Set(['move']), broken)).not.toThrow();
  });
});

describe('tip sequencing', () => {
  const ctx = (over: Partial<Parameters<typeof nextTip>[1]>) => ({
    mode: 'foot' as const,
    device: 'keyboard' as const,
    done: new Set(['move', 'look', 'sprint']),
    busy: false,
    near: null,
    ...over,
  });
  it('shows the greet and car tips only next to a person or a car', () => {
    expect(nextTip(TIPS, ctx({}))?.id).toBe('map');
    expect(nextTip(TIPS, ctx({ near: 'person' }))?.id).toBe('greet');
    expect(nextTip(TIPS, ctx({ near: 'car' }))?.id).toBe('car');
    expect(nextTip(TIPS, ctx({ near: 'car', done: new Set(['move', 'look', 'sprint', 'car']) }))?.id).toBe('map');
  });
  it('walks through map, jobs and the time trial, each once', () => {
    const seen: string[] = [];
    const done = new Set(['move', 'look', 'sprint', 'greet', 'car']);
    for (let tip = nextTip(TIPS, ctx({ done })); tip; tip = nextTip(TIPS, ctx({ done }))) {
      seen.push(tip.id);
      done.add(tip.id);
    }
    expect(seen).toEqual(['map', 'jobs', 'race', 'talk', 'aim']);
  });
  it('stays quiet while busy (menus, cutscenes, races, tips off)', () => {
    expect(nextTip(TIPS, ctx({ busy: true, near: 'person' }))).toBeNull();
  });
  it('reads the interact prompt', () => {
    expect(promptNear('enter', null)).toBe('car');
    expect(promptNear('carjack', null)).toBe('car');
    expect(promptNear('feature', 'barks.prompt')).toBe('person');
    expect(promptNear('feature', 'shop.prompt')).toBeNull();
    expect(promptNear(null, null)).toBeNull();
  });
  it('completes greet, jobs and race on their events', () => {
    const p = newProgress();
    expect(tipCompleted('greet', p, sample({}), 0.1)).toBe(false);
    expect(tipCompleted('greet', p, sample({ greets: 1 }), 0.1)).toBe(true);
    expect(tipCompleted('jobsApp', p, sample({ racesApp: 1 }), 0.1)).toBe(false);
    expect(tipCompleted('jobsApp', p, sample({ jobsApp: 1 }), 0.1)).toBe(true);
    expect(tipCompleted('race', p, sample({ racesApp: 1 }), 0.1)).toBe(true);
    expect(tipCompleted('race', p, sample({ racing: true }), 0.1)).toBe(true);
  });
});

describe('per-profile tips', () => {
  it('replay clears only this profile and tells the coach', () => {
    const store = memory();
    saveDoneTips('guest', new Set(['move']), store);
    saveDoneTips('uabc', new Set(['map']), store);
    const target = new EventTarget();
    const heard = vi.fn();
    target.addEventListener(TIPS_REPLAY_EVENT, heard);
    vi.stubGlobal('window', target);
    try {
      replayTips('guest', store);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(loadDoneTips('guest', store)).toEqual(new Set());
    expect(loadDoneTips('uabc', store)).toEqual(new Set(['map']));
    expect(heard).toHaveBeenCalledOnce();
  });
  it('keeps one list per profile', () => {
    const store = memory();
    saveDoneTips('guest', new Set(['move']), store);
    expect(loadDoneTips('uabc', store)).toEqual(new Set());
    expect(loadDoneTips('guest', store)).toEqual(new Set(['move']));
  });
  it('migrates the old per-browser list into the first profile, once', () => {
    const store = memory('["move","map"]', LEGACY_TIPS_KEY);
    expect(loadDoneTips('guest', store)).toEqual(new Set(['move', 'map']));
    expect(store.values.has(LEGACY_TIPS_KEY)).toBe(false);
    expect(store.values.get(tipsStorageKey('guest'))).toBe('["move","map"]');
    expect(loadDoneTips('uabc', store)).toEqual(new Set());
  });
  it('ids profiles without storing the email', () => {
    expect(tipsProfileId(null)).toBe('guest');
    expect(tipsProfileId({ online: false, email: null })).toBe('guest');
    const id = tipsProfileId({ online: true, email: 'a@b.c' });
    expect(id).toMatch(/^u[0-9a-z]+$/);
    expect(id).not.toContain('a@b');
    expect(tipsProfileId({ online: true, email: 'a@b.c' })).toBe(id);
    expect(tipsProfileId({ online: true, email: 'x@b.c' })).not.toBe(id);
  });
});

describe('tipsDisabledByUrl', () => {
  it('hides tips in probes unless the front door is on', () => {
    expect(tipsDisabledByUrl('?probe&mode=fly')).toBe(true);
    expect(tipsDisabledByUrl('?probe&front&newPlayer')).toBe(false);
    expect(tipsDisabledByUrl('')).toBe(false);
  });
});

describe('tips and intro texts', () => {
  const locales = { en, ckb, ar } as const;
  it('every tip has a title and a line per device in every language', () => {
    for (const [name, locale] of Object.entries(locales)) {
      for (const tip of TIPS) {
        const entry = (locale.tips as unknown as Record<string, Record<string, string>>)[tip.id];
        expect(entry?.title, `${name} tips.${tip.id}.title`).toBeTruthy();
        for (const device of tip.devices) expect(entry?.[device], `${name} tips.${tip.id}.${device}`).toBeTruthy();
      }
    }
  });
  it('has every loading fact in every language', () => {
    for (const [name, locale] of Object.entries(locales)) {
      const facts = (locale.front as { facts: Record<string, string> }).facts;
      for (const key of FACT_KEYS) expect(facts[key], `${name} front.facts.${key}`).toBeTruthy();
    }
  });
  it('keeps Erbil places out of the loading facts shown in Slemani', () => {
    const erbil = /Erbil|Hewlêr|Citadel|Shar Park|Sami Abdulrahman|Mudhafaria|هەولێر|أربيل/;
    for (const [name, locale] of Object.entries(locales)) {
      const facts = (locale.front as { facts: Record<string, string> }).facts;
      for (const key of FACT_KEYS) expect(facts[key], `${name} front.facts.${key}`).not.toMatch(erbil);
    }
  });
  it('has the intro lines and the chapter words in every language', () => {
    for (const [name, locale] of Object.entries(locales)) {
      const intro = locale.intro as Record<string, string>;
      for (const key of ['chapterN', 'location', 'arrive', 'skip', 'chapter1', 'chapter8']) {
        expect(intro[key], `${name} intro.${key}`).toBeTruthy();
      }
    }
  });
});
