import { describe, expect, it } from 'vitest';
import { CITY_EVENTS } from '../../src/content/cityEvents';
import { LANDMARKS } from '../../src/content/landmarks';
import { STREET_EVENT_TUNING } from '../../src/content/streetEvents';
import { BARKS } from '../../src/content/barks';
import { makeProjection } from '../../src/engine/geo/projection';
import { insideZone, landmarkZones, quietZones } from '../../src/game/combat/noWeaponZones';
import { greetLine } from '../../src/game/features/barks';
import {
  activeEvents,
  calendarDay,
  crowdBoost,
  eventsOnDay,
  parkAt,
  parseEventOverride,
  type CalendarDay,
} from '../../src/game/features/cityCalendar';

const ids = (d: CalendarDay, hour: number): string[] => activeEvents(d, hour).map((e) => e.id);
const FRIDAY: CalendarDay = { month: 11, day: 13, weekday: 5 };
const TUESDAY: CalendarDay = { month: 11, day: 17, weekday: 2 };
const NEWROZ: CalendarDay = { month: 3, day: 21, weekday: 6 };

describe('city events calendar', () => {
  it('runs Friday picnics in the afternoon and a quiet bazaar at noon, only on Fridays', () => {
    expect(ids(FRIDAY, 15)).toContain('friday_picnic');
    expect(ids(FRIDAY, 12)).toEqual(['friday_noon']);
    expect(ids(FRIDAY, 9)).toEqual([]);
    expect(ids(TUESDAY, 15)).toEqual([]);
  });

  it('runs the evening promenade every evening', () => {
    expect(ids(TUESDAY, 20)).toEqual(['evening_promenade']);
    expect(ids(TUESDAY, 23.5)).toEqual([]);
  });

  it('runs Newroz on 20–22 March, with the bonfire night wrapping past midnight', () => {
    expect(ids(NEWROZ, 10)).toEqual(['newroz']);
    expect(ids(NEWROZ, 21)).toEqual(expect.arrayContaining(['newroz', 'newroz_night']));
    expect(ids(NEWROZ, 1)).toContain('newroz_night');
    expect(ids({ month: 3, day: 23, weekday: 1 }, 12)).toEqual([]);
    expect(ids({ month: 3, day: 19, weekday: 4 }, 12)).toEqual([]);
  });

  it('lists the whole day for the phone, whatever the hour', () => {
    expect(eventsOnDay(FRIDAY).map((e) => e.id)).toEqual(['friday_picnic', 'friday_noon', 'evening_promenade']);
    expect(eventsOnDay(TUESDAY).map((e) => e.id)).toEqual(['evening_promenade']);
  });

  it('forces Newroz or Friday from the URL switch', () => {
    const now = new Date(2026, 10, 15, 12); // a Sunday in November
    expect(parseEventOverride('?event=newroz')).toBe('newroz');
    expect(parseEventOverride('?event=party')).toBeNull();
    expect(calendarDay(now, 'newroz')).toMatchObject({ month: 3, day: 21 });
    expect(calendarDay(now, 'friday').weekday).toBe(5);
    expect(calendarDay(now, null)).toEqual({ month: 11, day: 15, weekday: 0 });
  });
});

describe('crowd boosts', () => {
  it('fills the parks on Friday afternoon with families and empties the core at Friday noon', () => {
    const picnic = crowdBoost(activeEvents(FRIDAY, 15), 'public_park', false);
    expect(picnic.people).toBeGreaterThan(1);
    expect(picnic.groups).toBeGreaterThanOrEqual(0.5);
    expect(crowdBoost(activeEvents(FRIDAY, 12), null, true).people).toBeLessThan(1);
    expect(crowdBoost(activeEvents(TUESDAY, 15), 'azadi_park', true)).toEqual({ people: 1, groups: 0 });
  });

  it('boosts only Azadi Park for the evening promenade', () => {
    const evening = activeEvents(TUESDAY, 20);
    expect(crowdBoost(evening, 'azadi_park', true).people).toBeGreaterThan(1);
    expect(crowdBoost(evening, 'public_park', false).people).toBe(1);
  });

  it('finds the park the player is in', () => {
    const parks = [
      { id: 'a', x: 0, z: 0 },
      { id: 'b', x: 1000, z: 0 },
    ];
    expect(parkAt(parks, 900, 10, 450)).toBe('b');
    expect(parkAt(parks, 500, 0, 450)).toBeNull();
  });
});

describe('quiet zones and greetings', () => {
  it('places no event site in or near a mosque, shrine or memorial', () => {
    const p = makeProjection({ lat: 36.1898, lon: 44.009 });
    const zones = quietZones(
      landmarkZones(LANDMARKS, (a, b) => p.toLocal(a, b)),
      STREET_EVENT_TUNING.quietMargin,
    ).map((q) => ({ x: q.x, z: q.z, r: q.radius }));
    // the furthest prop (bulb ring, flags, blankets) must stay outside too
    const reach = Math.max(CITY_EVENTS.bulbRing, CITY_EVENTS.flagRing, CITY_EVENTS.blanketSpread[1]);
    for (const s of CITY_EVENTS.sites) {
      const q = p.toLocal(s.lat, s.lon);
      const grown = zones.map((zn) => ({ ...zn, r: zn.r + reach }));
      expect(insideZone(grown, q.x, q.z)).toBe(false);
    }
  });

  it('greets with Newroz lines on Newroz', () => {
    const ctx = { hour: 12, shopkeeper: false, bazaar: false, tea: null, newroz: true };
    expect(greetLine(ctx, BARKS, () => 0)).toMatch(/^barks\.newroz\./);
    expect(greetLine({ ...ctx, newroz: false }, BARKS, () => 0)).not.toMatch(/^barks\.newroz\./);
  });
});
