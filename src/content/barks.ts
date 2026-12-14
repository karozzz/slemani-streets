import { z } from 'zod';

const keys = z.array(z.string().startsWith('barks.')).min(1);

/**
 * Street greetings (ambient talk): the player greets an adult on foot, people greet a player who stands nearby, and a
 * fast driver near pedestrians hears a mild complaint. Lines are keys in the `barks` bundle; children never take part.
 */
export const BARKS = z
  .object({
    /** The greet prompt shows for an adult within this distance (m) inside the player's facing cone (cos of half-angle). */
    greetRadius: z.number().positive(),
    greetConeCos: z.number().min(-1).max(1),
    /** A person greeted (either way) is not greeted again for this long (s). */
    personCooldownSeconds: z.number().positive(),
    /** How long the greeted person stops and faces the player (s), the player's wave (s) and the bubble (s). */
    holdSeconds: z.number().positive(),
    waveSeconds: z.number().positive(),
    bubbleSeconds: z.number().positive(),
    /** The bubble fades over its last this-many seconds. */
    fadeSeconds: z.number().positive(),
    /** Bubble anchor above a person's feet (m). */
    headHeight: z.number().positive(),
    /** A tea invitation needs a serving tea spot within this distance (m). */
    teaRadius: z.number().positive(),
    /** Someone greets first after the player stands still this long (s), with this chance per second, within this radius (m). */
    standSeconds: z.number().nonnegative(),
    standMaxSpeed: z.number().nonnegative(),
    greetFirstChance: z.number().min(0).max(1),
    greetFirstRadius: z.number().positive(),
    /** Driving faster than this (km/h) with a person within `driveRadius` (m) draws a complaint, at most once per gap (s). */
    driveKmh: z.number().positive(),
    driveRadius: z.number().positive(),
    driveGapSeconds: z.number().positive(),
    /** Any two unprompted lines (greet-first, complaints) keep at least this gap (s). */
    ambientGapSeconds: z.number().nonnegative(),
    /** Clock hours: morning [from, to), evening [from, to). */
    morning: z.tuple([z.number().min(0).max(24), z.number().min(0).max(24)]),
    evening: z.tuple([z.number().min(0).max(24), z.number().min(0).max(24)]),
    lines: z.object({
      any: keys,
      morning: keys,
      evening: keys,
      bazaar: keys,
      shop: keys,
      /** `{{dir}}` (a `barks.dir.*` key's text) and `{{m}}` (metres) point to the tea spot. */
      tea: keys,
      drive: keys,
      /** Newroz greetings, used for about half the replies while Newroz is on (city events calendar). */
      newroz: keys,
      /** Thanks for a gift of tea or spices (`hospitality.ts`). */
      gift: keys,
    }),
  })
  .parse({
    greetRadius: 3,
    greetConeCos: 0.5,
    personCooldownSeconds: 60,
    holdSeconds: 3,
    waveSeconds: 1.2,
    bubbleSeconds: 3.5,
    fadeSeconds: 0.6,
    headHeight: 1.95,
    teaRadius: 60,
    standSeconds: 2.5,
    standMaxSpeed: 0.3,
    greetFirstChance: 0.12,
    greetFirstRadius: 4,
    driveKmh: 45,
    driveRadius: 9,
    driveGapSeconds: 12,
    ambientGapSeconds: 8,
    morning: [5, 11],
    evening: [17, 22],
    lines: {
      any: ['barks.any.0', 'barks.any.1', 'barks.any.2', 'barks.any.3'],
      morning: ['barks.morning.0', 'barks.morning.1', 'barks.morning.2'],
      evening: ['barks.evening.0', 'barks.evening.1', 'barks.evening.2'],
      bazaar: ['barks.bazaar.0', 'barks.bazaar.1'],
      shop: ['barks.shop.0', 'barks.shop.1', 'barks.shop.2'],
      tea: ['barks.tea.0', 'barks.tea.1'],
      drive: ['barks.drive.0', 'barks.drive.1', 'barks.drive.2'],
      newroz: ['barks.newroz.0', 'barks.newroz.1', 'barks.newroz.2'],
      gift: ['barks.gift.0', 'barks.gift.1', 'barks.gift.2'],
    },
  });

export type BarkTunables = typeof BARKS;
