import { describe, expect, it } from 'vitest';
import { adKind, followAdDue, freePlay } from '../../src/ui/features/followAd/schedule';

describe('follow ad schedule', () => {
  it('shows first at 2 min, then every 5 min', () => {
    expect(followAdDue(119, 0)).toBe(false);
    expect(followAdDue(120, 0)).toBe(true);
    expect(followAdDue(419, 1)).toBe(false);
    expect(followAdDue(420, 1)).toBe(true);
    expect(followAdDue(720, 2)).toBe(true);
  });

  it('alternates video and card, video first', () => {
    expect([0, 1, 2, 3].map(adKind)).toEqual(['video', 'card', 'video', 'card']);
  });

  it('counts only plain free play', () => {
    const g = {
      session: 'playing',
      phase: 'ready',
      intro: null,
      curtain: false,
      mapOpen: false,
      settingsOpen: false,
      travel: 'idle',
      dialogue: null,
      chapterCard: null,
      combat: null,
    } as const;
    const f = {
      photoMode: false,
      phoneOpen: false,
      dominoesOpen: false,
      followAdOpen: false,
      shopOpen: null,
      panel: null,
    };
    expect(freePlay(g, f, false)).toBe(true);
    expect(freePlay(g, f, true)).toBe(false);
    expect(freePlay({ ...g, settingsOpen: true }, f, false)).toBe(false);
    const line = {
      speaker: 'azad',
      nameKey: null,
      lineKey: 'l',
      index: 0,
      total: 1,
      pitch: 1,
      voice: null,
      remote: false,
    };
    expect(freePlay({ ...g, dialogue: line }, f, false)).toBe(false);
  });
});
