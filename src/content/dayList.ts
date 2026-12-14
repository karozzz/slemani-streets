import { z } from 'zod';
import { StatIdSchema } from './features';

/**
 * Welcome list and Today's list (backlog G05): what to do in free roam. A task is done when the sum of its stats has
 * grown by `amount` since the list started (`live` tasks are seen by the module instead). Rewards in IQD are first
 * guesses. No task rewards violence. Text: `list.task.<id>` in the `features` namespace.
 */

export const ShowMeSchema = z.enum(['tea', 'food', 'citadel']);
export type ShowMe = z.infer<typeof ShowMeSchema>;

export const TaskSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+$/),
  /** Counted together (a fare or a delivery). Empty for a `live` task. */
  stats: z.array(StatIdSchema),
  amount: z.number().positive(),
  /** Paid when done (daily tasks; the welcome list pays once for all six). */
  reward: z.number().int().nonnegative(),
  /** "Show me" sets the GPS to the nearest such place. */
  showMe: ShowMeSchema.optional(),
  /** The feature module the task needs; it is left out while that module is absent. */
  requires: z.string().optional(),
  /** Seen in the world, not counted: sitting in a car, a waypoint set on the map. */
  live: z.enum(['drive', 'waypoint']).optional(),
});
export type Task = z.infer<typeof TaskSchema>;

const tasks = (list: unknown): readonly Task[] =>
  z
    .array(TaskSchema)
    .superRefine((all, ctx) => {
      const ids = new Set<string>();
      for (const t of all) {
        if (ids.has(t.id)) ctx.addIssue({ code: 'custom', message: `duplicate task ${t.id}` });
        ids.add(t.id);
        if ((t.live === undefined) === (t.stats.length === 0))
          ctx.addIssue({ code: 'custom', message: `task ${t.id} needs stats or live, not both` });
      }
    })
    .parse(list);

/** A new profile's first goals, one bit each in the `welcome` stat (all six = 63, the `welcome_done` milestone). */
export const WELCOME_TASKS: readonly Task[] = tasks([
  { id: 'tea', stats: ['teaCups'], amount: 1, reward: 0, showMe: 'tea' },
  { id: 'car', stats: [], amount: 1, reward: 0, live: 'drive' },
  { id: 'waypoint', stats: [], amount: 1, reward: 0, live: 'waypoint' },
  { id: 'eat', stats: ['meals'], amount: 1, reward: 0, showMe: 'food', requires: 'food' },
  { id: 'photo', stats: ['photos'], amount: 1, reward: 0, showMe: 'citadel' },
  { id: 'job', stats: ['fares', 'deliveries'], amount: 1, reward: 0 },
]);

/** Three a day are drawn from this pool (those whose module is present). */
export const DAILY_POOL: readonly Task[] = tasks([
  { id: 'drive5', stats: ['drivenM'], amount: 5000, reward: 1000 },
  { id: 'fares2', stats: ['fares'], amount: 2, reward: 1500 },
  { id: 'domino', stats: ['dominoWins'], amount: 1, reward: 1000, showMe: 'tea' },
  { id: 'help', stats: ['streetHelp'], amount: 1, reward: 1000 },
  { id: 'teas3', stats: ['teaCups'], amount: 3, reward: 500, showMe: 'tea' },
  { id: 'walk2', stats: ['walkedM'], amount: 2000, reward: 500 },
  { id: 'meal', stats: ['meals'], amount: 1, reward: 500, showMe: 'food', requires: 'food' },
  { id: 'photos2', stats: ['photos'], amount: 2, reward: 500, showMe: 'citadel' },
  { id: 'delivery', stats: ['deliveries'], amount: 1, reward: 1500 },
  { id: 'greet5', stats: ['greetings'], amount: 5, reward: 500, requires: 'barks' },
  { id: 'lap', stats: ['races'], amount: 1, reward: 1500, requires: 'races' },
]);

export const DAY_LIST = z
  .object({
    tasksPerDay: z.literal(3),
    /** Paid once when every welcome task is done. */
    welcomeReward: z.number().int().nonnegative(),
    /** Paid when all of a day's tasks are done. */
    allDoneBonus: z.number().int().nonnegative(),
    /** Mixed with the day number to draw the day's tasks (the same for everyone on a day). */
    seed: z.number().int(),
    /** Where "Show me" points for a photo of the Citadel: Shar Park, below it. */
    citadelView: z.object({ lat: z.number(), lon: z.number() }),
  })
  .parse({
    tasksPerDay: 3,
    welcomeReward: 3000,
    allDoneBonus: 2000,
    seed: 0x5eed,
    citadelView: { lat: 36.189, lon: 44.0088 },
  });
