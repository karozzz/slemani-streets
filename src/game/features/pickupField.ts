import { PICKUP_RULES, type PickupKind, type PickupSpot } from '../../content/pickups';

/** A pickup in the world: where it is (valid once `placed`) and when it is back. */
export interface PickupState {
  readonly spot: PickupSpot;
  /** Guessed world position (from lat/lon), snapped to the pavement when placed. */
  readonly guess: { readonly x: number; readonly z: number };
  x: number;
  y: number;
  z: number;
  placed: boolean;
  /** Seconds until it is available again (0 = available). */
  away: number;
}

/** What the player could use right now; a pickup is only taken when it helps. */
export interface PlayerNeeds {
  readonly health: number;
  readonly maxHealth: number;
  readonly armor: number;
  readonly maxArmor: number;
}

/** True if taking this kind would change anything. */
export function useful(kind: PickupKind, n: PlayerNeeds): boolean {
  const r = PICKUP_RULES[kind];
  return (r.health > 0 && n.health < n.maxHealth) || (r.armor > 0 && n.armor < n.maxArmor);
}

/**
 * The pickup field (pure): placement state, respawn timers and the claim rule. Taken only on foot, within `reach`
 * (horizontal, with a vertical tolerance), when useful; then away for the kind's respawn time.
 */
export class PickupField {
  readonly items: PickupState[];

  constructor(spots: readonly PickupSpot[], toWorld: (lat: number, lon: number) => { x: number; z: number }) {
    this.items = spots.map((spot) => ({
      spot,
      guess: toWorld(spot.lat, spot.lon),
      x: 0,
      y: 0,
      z: 0,
      placed: false,
      away: 0,
    }));
  }

  /** Counts respawn timers down. */
  tick(dt: number): void {
    for (const p of this.items) if (p.away > 0) p.away = Math.max(0, p.away - dt);
  }

  /** The first available, placed pickup the player can take here, or null. */
  claimable(x: number, y: number, z: number, reach: number, needs: PlayerNeeds): PickupState | null {
    for (const p of this.items) {
      if (!p.placed || p.away > 0) continue;
      if (Math.abs(p.y - y) > 2.5 || Math.hypot(p.x - x, p.z - z) > reach) continue;
      if (useful(p.spot.kind, needs)) return p;
    }
    return null;
  }

  take(p: PickupState): void {
    p.away = PICKUP_RULES[p.spot.kind].respawnSeconds;
  }
}
