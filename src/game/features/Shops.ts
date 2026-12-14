import { Mesh, MeshBasicMaterial, RingGeometry, type Object3D } from 'three/webgpu';
import { SHOP_SPOTS, SHOP_TUNING, type ShopKind } from '../../content/shops';
import type { FeatureHost } from './host';
import { CROWD_MOTION } from '../../content/pedestrians';
import type { CrowdSpot } from '../systems/WalkerCrowd';
import { PLACE_INTERVAL, placeNear, type Placeable } from './placement';

const HIDDEN_Y = -500;
const RING_COLOR: Readonly<Record<ShopKind, number>> = { tailor: 0xd9a0c8, barber: 0x7fc4e0 };

interface ShopState extends Placeable {
  readonly kind: ShopKind;
  readonly ring: Mesh;
}

const NEVER = (): boolean => false;

/** Tailor and barber spots (FEATURE_GAP #10): placed on the pavement, marked by a soft ground ring. */
export class Shops {
  private readonly items: ShopState[];
  private readonly geometry = new RingGeometry(0.8, 1.05, 40);
  private readonly materials: MeshBasicMaterial[] = [];
  private placeIn = 0;

  constructor(
    private readonly host: FeatureHost,
    root: Object3D,
  ) {
    this.geometry.rotateX(-Math.PI / 2);
    this.items = SHOP_SPOTS.map((spot) => {
      const material = new MeshBasicMaterial({
        color: RING_COLOR[spot.kind],
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
      });
      this.materials.push(material);
      const ring = new Mesh(this.geometry, material);
      ring.name = `shop_${spot.id}`;
      ring.position.set(0, HIDDEN_Y, 0);
      root.add(ring);
      return { kind: spot.kind, ring, guess: host.toWorld(spot.lat, spot.lon), x: 0, y: 0, z: 0, placed: false };
    });
  }

  step(dt: number, x: number, z: number): void {
    this.placeIn -= dt;
    if (this.placeIn > 0) return;
    this.placeIn = PLACE_INTERVAL;
    const t = SHOP_TUNING;
    placeNear(this.items, this.host, x, z, t.drawDistance + t.snapRadius, t.snapRadius, NEVER);
    for (const it of this.items) if (it.placed) it.ring.position.set(it.x, it.y + 0.05, it.z);
  }

  /** Shop fronts for the crowd (a shopkeeper and a customer), open during `CROWD_MOTION.shopHours`. */
  crowdSpots(out: CrowdSpot[], hour: number): void {
    const [from, to] = CROWD_MOTION.shopHours;
    const open = hour >= from && hour < to;
    for (const it of this.items) out.push({ x: it.x, z: it.z, open: open && it.placed, shop: true });
  }

  /** The shop the player stands at, or null. */
  at(x: number, y: number, z: number): ShopKind | null {
    for (const it of this.items) {
      if (it.placed && Math.abs(it.y - y) < 2.5 && Math.hypot(it.x - x, it.z - z) <= SHOP_TUNING.reach) return it.kind;
    }
    return null;
  }

  /** Probe: placed shop spots. */
  placed(): Array<{ kind: ShopKind; x: number; z: number }> {
    return this.items.filter((it) => it.placed).map((it) => ({ kind: it.kind, x: it.x, z: it.z }));
  }

  dispose(): void {
    for (const it of this.items) it.ring.removeFromParent();
    this.geometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}
