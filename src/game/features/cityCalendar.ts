import { CITY_EVENTS, type CityEvent, type CityEventId } from '../../content/cityEvents';

/** A calendar day: month 1–12, day of the month, weekday 0 = Sunday … 6 = Saturday. */
export interface CalendarDay {
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
}

/** A forced day for testing (`?event=newroz` puts the city on 21 March, `?event=friday` on a Friday). */
export type EventOverride = 'newroz' | 'friday';

export function parseEventOverride(search: string): EventOverride | null {
  const v = new URLSearchParams(search).get('event');
  return v === 'newroz' || v === 'friday' ? v : null;
}

export function calendarDay(now: Date, override: EventOverride | null): CalendarDay {
  const real = { month: now.getMonth() + 1, day: now.getDate(), weekday: now.getDay() };
  if (override === 'newroz') return { ...real, month: 3, day: 21 };
  if (override === 'friday') return { ...real, weekday: 5 };
  return real;
}

/** Today for the running game: the player's local date, forced by the URL's `?event=` when given. */
export function currentDay(now: Date = new Date()): CalendarDay {
  return calendarDay(now, parseEventOverride(globalThis.location?.search ?? ''));
}

function inHours(hour: number, [from, to]: readonly [number, number]): boolean {
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

function onDay(e: CityEvent, d: CalendarDay): boolean {
  if (e.weekdays && !e.weekdays.includes(d.weekday)) return false;
  if (!e.dates) return true;
  const at = d.month * 100 + d.day;
  const from = e.dates.from[0] * 100 + e.dates.from[1];
  const to = e.dates.to[0] * 100 + e.dates.to[1];
  return from <= to ? at >= from && at <= to : at >= from || at <= to;
}

/** Events that run some time on day `d` (the phone's "Today in Slemani"). */
export function eventsOnDay(d: CalendarDay, events: readonly CityEvent[] = CITY_EVENTS.events): CityEvent[] {
  return events.filter((e) => onDay(e, d));
}

/** Events running on day `d` at clock `hour`. */
export function activeEvents(
  d: CalendarDay,
  hour: number,
  events: readonly CityEvent[] = CITY_EVENTS.events,
): CityEvent[] {
  return events.filter((e) => onDay(e, d) && inHours(hour, e.hours));
}

export function isActive(active: readonly CityEvent[], id: CityEventId): boolean {
  return active.some((e) => e.id === id);
}

/** True when the dancing circles are out at `hour`. */
export function dancing(hour: number): boolean {
  return inHours(hour, CITY_EVENTS.danceHours);
}

/**
 * Crowd change where the player is: the product of every active event's factor for the area (`park` is the landmark
 * id of the park the player is in, or null), and the least group chance the boosted parks ask for.
 */
export function crowdBoost(
  active: readonly CityEvent[],
  park: string | null,
  core: boolean,
): { people: number; groups: number } {
  let people = 1;
  let groups = 0;
  for (const e of active) {
    if (park !== null && e.parks.includes(park)) {
      people *= e.people.park;
      groups = Math.max(groups, e.parkGroups);
    } else people *= core ? e.people.core : e.people.city;
  }
  return { people, groups };
}

/** The listed park whose centre is within `radius` of (x, z), nearest first; null when none. */
export function parkAt(
  parks: ReadonlyArray<{ readonly id: string; readonly x: number; readonly z: number }>,
  x: number,
  z: number,
  radius: number,
): string | null {
  let best: string | null = null;
  let bestD = radius;
  for (const p of parks) {
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bestD) {
      best = p.id;
      bestD = d;
    }
  }
  return best;
}
