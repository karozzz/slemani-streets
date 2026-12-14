import { z } from 'zod';

/**
 * Front door (ADR-032): the title flyover, the character studio camera, the start-of-game intro and the controls
 * tutorial. Distances in metres, angles in degrees, times in seconds.
 */

const Positive = z.number().positive();

export const FrontDoorSchema = z.object({
  /** Where a new game starts: Sara Square, the city origin, where the story begins with Mam Rahim. */
  start: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }),
  /** Slow orbit over the city behind the title menu (centred on the player: the start point on a fresh start). */
  title: z.object({
    radius: Positive,
    /** Camera height above the centre's ground. */
    height: Positive,
    /** Orbit speed (deg/s); reduced motion uses `reducedSpeed`. */
    speed: Positive,
    reducedSpeed: z.number().min(0),
    /** Look pitch (negative = down); shallow so the mountains stay on the skyline. */
    pitch: z.number().min(-60).max(10),
    /** Compass heading the orbit starts looking towards (Goyzha mountain is north-east of the centre). */
    startHeading: z.number().min(0).max(360),
    /** Gentle rise and fall of the camera (m) and its period (s). */
    bob: z.number().min(0),
    bobPeriod: Positive,
  }),
  /** Character studio: camera in front of the player, dragged round them, zoomed to the face or the whole body. */
  studio: z.object({
    body: z.object({ distance: Positive, height: Positive, lookHeight: Positive, fov: Positive }),
    face: z.object({ distance: Positive, height: Positive, lookHeight: Positive, fov: Positive }),
    /** Player heading in the studio (compass deg): faces the camera with the open square behind the camera. */
    heading: z.number().min(0).max(360),
    /** Screen-space shift of the character (fraction of the view width) so the side panel doesn't cover them. */
    sideShift: z.number().min(-0.5).max(0.5),
    /** The same on screens narrower than `compactWidth` (CSS px), where the panel takes about half the width. */
    sideShiftCompact: z.number().min(-0.5).max(0.5),
    compactWidth: z.number().int().positive(),
    /** Easing rate of zoom and turn (1/s). */
    ease: Positive,
    /** Radians of turn per pixel dragged. */
    dragTurn: Positive,
  }),
  /** Start of the game: chapter card over an establishing shot, then the camera comes down to the player. */
  intro: z.object({
    establish: Positive,
    arrive: Positive,
    /** Establishing shot: above and behind the meeting point, slowly drifting. */
    height: Positive,
    distance: Positive,
    drift: z.number().min(0),
    pitch: z.number().min(-60).max(10),
    /** Delay after the intro before Mam Rahim speaks. */
    talkDelay: Positive,
  }),
  /** Continue from the title: the camera glides from the flyover down to the player. */
  continueGlide: Positive,
  /** Black curtain fade (s); CSS uses the same value. */
  curtain: Positive,
});
export type FrontDoorTuning = z.infer<typeof FrontDoorSchema>;

export const FRONT_DOOR: FrontDoorTuning = FrontDoorSchema.parse({
  start: { lat: 35.5569, lon: 45.4431 },
  title: {
    radius: 340,
    height: 120,
    speed: 1.1,
    reducedSpeed: 0.15,
    pitch: -9,
    startHeading: 40,
    bob: 6,
    bobPeriod: 40,
  },
  studio: {
    body: { distance: 3.4, height: 1.25, lookHeight: 1.02, fov: 40 },
    face: { distance: 1.1, height: 1.63, lookHeight: 1.62, fov: 32 },
    heading: 100,
    sideShift: 0.16,
    sideShiftCompact: 0.25,
    compactWidth: 1000,
    ease: 6,
    dragTurn: 0.008,
  },
  intro: {
    establish: 5.5,
    arrive: 4,
    height: 95,
    distance: 210,
    drift: 2.2,
    pitch: -14,
    talkDelay: 0.8,
  },
  continueGlide: 2.6,
  curtain: 0.45,
});

/**
 * A controls tip of the first-play tutorial. `done` names the action that completes it without a tap. The game has no
 * gamepad gameplay yet (a pad only drives the menus), so a pad player sees the keyboard wording.
 */
export const TipSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  /** Where the tip applies. */
  context: z.enum(['foot', 'drive']),
  /** Translation keys per input device (`tips.<id>.keyboard` …). */
  devices: z.array(z.enum(['keyboard', 'touch'])).min(1),
  done: z.enum(['move', 'look', 'sprint', 'enterCar', 'map', 'drive', 'talk', 'aim', 'greet', 'jobsApp', 'race']),
  /** Shown only while this is near (a person to greet, a car to get into); absent = whenever the mode fits. */
  near: z.enum(['person', 'car']).optional(),
});
export type Tip = z.infer<typeof TipSchema>;

export const TIPS: readonly Tip[] = z.array(TipSchema).parse([
  { id: 'move', context: 'foot', devices: ['keyboard', 'touch'], done: 'move' },
  { id: 'look', context: 'foot', devices: ['keyboard', 'touch'], done: 'look' },
  { id: 'sprint', context: 'foot', devices: ['keyboard', 'touch'], done: 'sprint' },
  { id: 'greet', context: 'foot', devices: ['keyboard', 'touch'], done: 'greet', near: 'person' },
  { id: 'car', context: 'foot', devices: ['keyboard', 'touch'], done: 'enterCar', near: 'car' },
  { id: 'map', context: 'foot', devices: ['keyboard', 'touch'], done: 'map' },
  { id: 'jobs', context: 'foot', devices: ['keyboard', 'touch'], done: 'jobsApp' },
  { id: 'race', context: 'foot', devices: ['keyboard', 'touch'], done: 'race' },
  { id: 'talk', context: 'foot', devices: ['keyboard', 'touch'], done: 'talk' },
  { id: 'aim', context: 'foot', devices: ['keyboard', 'touch'], done: 'aim' },
  { id: 'drive', context: 'drive', devices: ['keyboard', 'touch'], done: 'drive' },
]);

/** Tip pacing and the action thresholds that complete a tip (speeds in m/s, look distance in pixels). */
export const TIP_TIMING = z
  .object({
    /** Seconds between one tip being dismissed and the next appearing. */
    gap: Positive,
    /** Seconds a tip waits (not busy) before it shows. */
    firstDelay: Positive,
    /** Walking: above this speed for `moveHold` seconds. */
    moveSpeed: Positive,
    moveHold: Positive,
    sprintSpeed: Positive,
    driveSpeed: Positive,
    /** Mouse (while captured) or finger drag distance that counts as looking around. */
    lookPixels: Positive,
  })
  .parse({ gap: 2.5, firstDelay: 1.5, moveSpeed: 1, moveHold: 1, sprintSpeed: 5, driveSpeed: 5, lookPixels: 300 });

/** Loading-screen "Did you know?" facts (`front.facts.<key>`), shown in turn from a random start. */
export const FACT_KEYS = [
  'founding',
  'poets',
  'teahouses',
  'newroz',
  'mountains',
  'bazaar',
  'sara',
  'hospitality',
] as const;
