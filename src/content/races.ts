import { z } from 'zod';

/**
 * Checkpoint time trials (backlog G11): hand-picked runs on Erbil's rings and main avenues. Checkpoints are points
 * taken from the road polylines of `public/city/map.binz` on the carriageway that drives the right way (tests check
 * every one snaps to the route graph and stays clear of the quiet zones). Times are seconds; strings are keys.
 */
const LatLonSchema = z.tuple([z.number().min(35.9).max(36.5), z.number().min(43.7).max(44.3)]);

const RouteSchema = z
  .object({
    /** Also names the saved stats `lap_<id>_cs` (best, centiseconds) and `lap_<id>_m` (medal 0–3). */
    id: z.enum(['r60', 'r100', 'gulan', 'airport']),
    /** The first checkpoint is the start gate. */
    checkpoints: z.array(LatLonSchema).min(3).max(16),
    medals: z.object({ gold: z.number().positive(), silver: z.number().positive(), bronze: z.number().positive() }),
  })
  .refine((r) => r.medals.gold < r.medals.silver && r.medals.silver < r.medals.bronze, 'medal times out of order');

export type RaceRoute = z.infer<typeof RouteSchema>;
export type RouteId = RaceRoute['id'];

export const RACE_ROUTES: readonly RaceRoute[] = z.array(RouteSchema).parse([
  {
    // The 60 m Road (Kurdistan Street) from the south-west round the west side, clockwise.
    id: 'r60',
    checkpoints: [
      [36.175591, 44.002219],
      [36.178472, 43.997188],
      [36.182926, 43.994366],
      [36.187763, 43.993848],
      [36.190984, 43.99389],
      [36.194875, 43.994372],
      [36.197815, 43.996528],
      [36.200539, 44.000535],
      [36.202325, 44.004439],
    ],
    medals: { gold: 170, silver: 215, bronze: 270 },
  },
  {
    // The 100 m Road (Peshawa Qazi Street) down the east side, north-east to south.
    id: 'r100',
    checkpoints: [
      [36.207578, 44.044356],
      [36.198992, 44.043224],
      [36.191204, 44.041304],
      [36.184123, 44.039431],
      [36.17726, 44.038196],
      [36.169062, 44.036985],
      [36.160982, 44.030521],
      [36.156477, 44.020849],
      [36.156178, 44.009612],
    ],
    medals: { gold: 340, silver: 425, bronze: 530 },
  },
  {
    // Gulan Street from the west round the north.
    id: 'gulan',
    checkpoints: [
      [36.182665, 43.975232],
      [36.185358, 43.97447],
      [36.194208, 43.977022],
      [36.201815, 43.981488],
      [36.208063, 43.985926],
      [36.213996, 43.993211],
      [36.216646, 44.003212],
      [36.219476, 44.013305],
      [36.21878, 44.024998],
    ],
    medals: { gold: 320, silver: 400, bronze: 500 },
  },
  {
    // The airport road, outbound towards the terminal.
    id: 'airport',
    checkpoints: [
      [36.196405, 43.991055],
      [36.198514, 43.984741],
      [36.200465, 43.978931],
      [36.202666, 43.972478],
      // Two on the interchange, where the next one would otherwise be 1.2 km on (taken from the one-way GPS route).
      [36.205414, 43.968214],
      [36.209689, 43.972276],
      [36.213673, 43.973148],
      [36.216855, 43.96608],
      [36.221205, 43.962429],
      [36.226716, 43.95874],
      [36.234215, 43.958573],
    ],
    medals: { gold: 270, silver: 340, bronze: 425 },
  },
]);

export const RACE_TUNING = z
  .object({
    /** A checkpoint counts within this distance (m) of its centre. */
    passRadius: z.number().positive(),
    /** The start gate offers the trial within this distance (m), in a car. */
    startRadius: z.number().positive(),
    countdownSeconds: z.number().int().positive(),
    /** Ring size (m) and its height above the road. */
    ringRadius: z.number().positive(),
    ringLift: z.number(),
    /** Cash (IQD) for a medal better than the saved one, by medal 1 bronze … 3 gold; XP for any finish. */
    medalCash: z.tuple([
      z.number().int().nonnegative(),
      z.number().int().nonnegative(),
      z.number().int().nonnegative(),
    ]),
    finishXp: z.number().int().nonnegative(),
  })
  .parse({
    passRadius: 14,
    startRadius: 12,
    countdownSeconds: 3,
    ringRadius: 6,
    ringLift: 3,
    medalCash: [1500, 3000, 6000],
    finishXp: 40,
  });
