import { PICKUP_RULES, PICKUP_SPOTS, PICKUP_TUNING, type PickupKind } from '../../content/pickups';
import type { FeatureHost } from './host';
import { PickupField, type PlayerNeeds } from './pickupField';
import { PickupView } from './PickupView';
import { PLACE_INTERVAL, placeNear } from './placement';
import { buzz } from '../../engine/input/haptics';

const NEVER = (): boolean => false;

/** Places, draws and hands out world pickups (FEATURE_GAP #3). Driven by the feature hub. */
export class Pickups {
  readonly field: PickupField;
  private readonly view: PickupView;
  private placeIn = 0;

  constructor(private readonly host: FeatureHost) {
    const counts: Record<PickupKind, number> = { tea: 0, firstAid: 0, armour: 0 };
    for (const s of PICKUP_SPOTS) counts[s.kind]++;
    this.field = new PickupField(PICKUP_SPOTS, (lat, lon) => host.toWorld(lat, lon));
    this.view = new PickupView(host.root, counts);
  }

  /**
   * Places pickups whose ground has streamed in (near the player), counts respawns down and returns the kind taken
   * this step (or null). Only on foot.
   */
  step(dt: number, onFoot: boolean, x: number, y: number, z: number, needs: PlayerNeeds): PickupKind | null {
    this.field.tick(dt);
    this.placeIn -= dt;
    if (this.placeIn <= 0) {
      this.placeIn = PLACE_INTERVAL;
      const t = PICKUP_TUNING;
      placeNear(this.field.items, this.host, x, z, t.drawDistance + t.snapRadius, t.snapRadius, NEVER);
    }
    if (!onFoot) return null;
    const p = this.field.claimable(x, y, z, PICKUP_TUNING.reach, needs);
    if (!p) return null;
    const rule = PICKUP_RULES[p.spot.kind];
    if (rule.health > 0) this.host.heal(rule.health);
    if (rule.armor > 0) this.host.addArmor(rule.armor);
    this.field.take(p);
    buzz('pickup');
    return p.spot.kind;
  }

  /** True when a placed tea spot (a teahouse or a tea stall) is within `radius` of (x, z). */
  teaNear(x: number, z: number, radius: number): boolean {
    return this.nearestTea(x, z, radius, false) !== null;
  }

  /** The closest placed tea spot within `radius` of (x, z) (only one serving now when `open`), or null. */
  nearestTea(x: number, z: number, radius: number, open: boolean): { x: number; z: number } | null {
    let best: { x: number; z: number } | null = null;
    let bestD = radius;
    for (const p of this.field.items) {
      if (!p.placed || p.spot.kind !== 'tea' || (open && p.away > 0)) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d <= bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  render(dt: number, x: number, z: number): void {
    this.view.update(dt, this.field.items, x, z);
  }

  dispose(): void {
    this.view.dispose();
  }
}
