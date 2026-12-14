import { z } from 'zod';

/**
 * The light city events calendar (ambient world events, behaviour only): Friday picnics in the parks and a quieter
 * bazaar at Friday noon, the evening promenade in Azadi Park, and Newroz (20–22 March) with bonfires, Kurdistan flags,
 * dancing circles and festive lights. The date is the player's real local date and the hour is the game clock
 * (`?event=newroz` / `?event=friday` force one for testing). Nothing is placed in or near a mosque, shrine or memorial:
 * sites inside the quiet zones are dropped (CLAUDE.md §11). First guesses for G.
 */

export const CityEventIdSchema = z.enum([
  'friday_picnic',
  'friday_noon',
  'evening_promenade',
  'newroz',
  'newroz_night',
]);
export type CityEventId = z.infer<typeof CityEventIdSchema>;

const Hour = z.number().min(0).max(24);
const MonthDay = z.tuple([z.number().int().min(1).max(12), z.number().int().min(1).max(31)]);
const LatLon = z.object({ lat: z.number(), lon: z.number() });

export const CityEventSchema = z.object({
  id: CityEventIdSchema,
  /** Days of the week it runs on (0 = Sunday … 5 = Friday); every day when absent. */
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).optional(),
  /** Calendar window (month, day), inclusive; every date when absent. */
  dates: z.object({ from: MonthDay, to: MonthDay }).optional(),
  /** Clock hours [from, to); wraps past midnight when from > to. */
  hours: z.tuple([Hour, Hour]),
  /** Landmark ids of the parks its `park` boost applies around. */
  parks: z.array(z.string()),
  /** Crowd factor in those parks, in the old core and in the rest of the city (1 = no change). */
  people: z.object({ park: z.number().positive(), core: z.number().positive(), city: z.number().positive() }),
  /** Least chance (0–1) that an adult in the boosted parks walks with company (families with children). */
  parkGroups: z.number().min(0).max(1),
  /** "Today in Slemani" line on the phone (`features` namespace). */
  todayKey: z.string().startsWith('city.today.'),
});
export type CityEvent = z.infer<typeof CityEventSchema>;

export const CITY_EVENTS = z
  .object({
    /** A player within this distance (m) of a listed park's centre counts as in that park. */
    parkRadius: z.number().positive(),
    events: z.array(CityEventSchema).min(1),
    /** Open ground in the parks where bonfires, dancing circles, flags and picnic blankets go. */
    sites: z.array(LatLon).min(1),
    /** Dancers per circle (half in each look), circle radius (m), walking speed round it (m/s) and its hours. */
    dancers: z.number().int().min(2).max(16),
    circleRadius: z.number().positive(),
    danceSpeed: z.number().positive(),
    danceHours: z.tuple([Hour, Hour]),
    /** Flag poles per site, set this far (m) out from the centre, and their height (m). */
    flagsPerSite: z.number().int().min(0).max(4),
    flagRing: z.number().positive(),
    flagHeight: z.number().positive(),
    /** Festive bulbs per site, strung round this radius (m) at this height (m). Steady, never flashing. */
    bulbs: z.number().int().min(0).max(64),
    bulbRing: z.number().positive(),
    bulbHeight: z.number().positive(),
    /** Picnic blankets per site on Friday afternoons, scattered this far (m) from the centre. */
    blankets: z.number().int().min(0).max(12),
    blanketSpread: z.tuple([z.number().positive(), z.number().positive()]),
    /** Bonfire set this far (m) from the dancing circle's centre (fires stay clear of the dancers). */
    fireOffset: z.number().positive(),
  })
  .parse({
    parkRadius: 450,
    events: [
      {
        id: 'friday_picnic',
        weekdays: [5],
        hours: [13, 19],
        parks: ['azadi_park', 'public_park'],
        people: { park: 1.5, core: 1, city: 1 },
        parkGroups: 0.6,
        todayKey: 'city.today.friday_picnic',
      },
      {
        id: 'friday_noon',
        weekdays: [5],
        hours: [11, 14],
        parks: [],
        people: { park: 1, core: 0.55, city: 0.85 },
        parkGroups: 0,
        todayKey: 'city.today.friday_noon',
      },
      {
        id: 'evening_promenade',
        hours: [18, 23],
        parks: ['azadi_park'],
        people: { park: 1.3, core: 1, city: 1 },
        parkGroups: 0.5,
        todayKey: 'city.today.evening_promenade',
      },
      {
        id: 'newroz',
        dates: { from: [3, 20], to: [3, 22] },
        hours: [0, 24],
        parks: ['azadi_park', 'public_park'],
        people: { park: 1.4, core: 1.1, city: 1.1 },
        parkGroups: 0.6,
        todayKey: 'city.today.newroz',
      },
      {
        id: 'newroz_night',
        dates: { from: [3, 20], to: [3, 22] },
        hours: [18, 2],
        parks: [],
        people: { park: 1, core: 1, city: 1 },
        parkGroups: 0,
        todayKey: 'city.today.newroz_night',
      },
    ],
    // Azadi Park's open lawns (Sara Square and the bazaar sit by the Great Mosque's quiet zone).
    sites: [
      { lat: 35.5605, lon: 45.4325 },
      { lat: 35.5611, lon: 45.4338 },
      { lat: 35.5599, lon: 45.4313 },
    ],
    dancers: 10,
    circleRadius: 3.2,
    danceSpeed: 0.55,
    danceHours: [9, 24],
    flagsPerSite: 2,
    flagRing: 9,
    flagHeight: 6,
    bulbs: 28,
    bulbRing: 11,
    bulbHeight: 3.2,
    blankets: 5,
    blanketSpread: [8, 22],
    fireOffset: 7,
  });
export type CityEventsConfig = typeof CITY_EVENTS;
