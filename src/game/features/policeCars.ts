/** One patrol car as the radar sees it (a fixed pool, `count` entries live). */
export interface PatrolCarView {
  x: number;
  z: number;
  /** Unit driving direction. */
  dx: number;
  dz: number;
  /** Parked across a road (a roadblock). */
  block: boolean;
  /** Siren and lights on. */
  siren: boolean;
}

/**
 * The patrol cars (G14) as the police on foot, traffic, the `policeCars` module and the radar share them (written every
 * step, like `livePose`; not store state). `PoliceSystem` writes the heat side, `TrafficSystem` the cars, the module
 * the quiet-zone test. Without `quietAt` (module absent) no patrol car or roadblock is ever placed: fail closed.
 */
export const livePursuit = {
  /** Heat level the cars answer (0 while the player is down). */
  level: 0,
  /** The player's feet / car height, for the cars' line of sight. */
  y: 0,
  /** A standing officer on foot is near the player (then no new car is sent to a player on foot). */
  officerNear: false,
  /** Inside a quiet zone grown by its margin (`host.quietAt`); null until the module binds. */
  quietAt: null as ((x: number, z: number) => boolean) | null,
  /** Any patrol car sees the player this step. */
  carsSee: false,
  /** Nobody (on foot or in a car) sees the player: cars head for the last seen spot (`lkpX`, `lkpZ`) instead. */
  searching: false,
  lkpX: 0,
  lkpZ: 0,
  /** The player rammed a patrol car (read and cleared by the police). */
  rammed: false,
  /** Officers waiting to get out of a stopped car, and where. */
  doors: 0,
  doorX: 0,
  doorY: 0,
  doorZ: 0,
  /** Distance from the player to the nearest car with its siren on (Infinity when none). */
  nearest: Infinity,
  count: 0,
  cars: [] as PatrolCarView[],
};

/** Clears everything the cars wrote (a new world, tests). */
export function resetPursuit(): void {
  livePursuit.carsSee = false;
  livePursuit.searching = false;
  livePursuit.rammed = false;
  livePursuit.doors = 0;
  livePursuit.nearest = Infinity;
  livePursuit.count = 0;
}
