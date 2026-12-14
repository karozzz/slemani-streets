import type { Collider } from '@dimforge/rapier3d';
import type { BufferGeometry, Group, Material } from 'three/webgpu';
import { PROP_COLLIDERS } from '../../content/propColliders';
import type { Physics } from '../../engine/physics/Physics';
import { SIGNAL_HEADS } from '../../content/traffic';
import type { NavWorld } from '../../engine/nav/NavWorld';
import { InstanceBatch, packColor } from '../../engine/render/InstanceBatch';
import { MeshKit, Part } from '../factories/meshKit';
import { signalGroup, signalLamp, type SignalLamp } from '../systems/signals';

/** One drawn signal head: pole foot (x, y, z), yaw facing the approaching cars, and the phase of its approach. */
export interface SignalHeadPlacement {
  readonly node: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly group: 0 | 1;
}

/**
 * A head per approach into each signalised node: `setback` m back along the edge and just off its right-hand edge
 * (traffic drives on the right), facing the cars coming in. One-way edges leaving the node get none. Pure; unit-tested.
 */
export function signalHeadPlacements(
  nav: Pick<NavWorld, 'signals' | 'edges' | 'edgesAt'>,
  cfg = SIGNAL_HEADS,
): SignalHeadPlacement[] {
  const out: SignalHeadPlacement[] = [];
  for (const node of nav.signals) {
    for (const id of nav.edgesAt(node)) {
      const e = nav.edges.get(id);
      if (!e || e.roundabout) continue;
      const atA = e.a === node;
      if ((atA && e.oneway === 1) || (!atA && e.oneway === -1)) continue;
      const i = atA ? 0 : e.lengths.length - 1;
      const j = atA ? 1 : i - 1;
      const p = e.points;
      const nx = p[i * 3] ?? 0;
      const nz = p[i * 3 + 2] ?? 0;
      // u: from the node out along the approach (towards the cars); the cars head -u, their right is (u.z, -u.x).
      let ux = (p[j * 3] ?? 0) - nx;
      let uz = (p[j * 3 + 2] ?? 0) - nz;
      const l = Math.hypot(ux, uz) || 1;
      ux /= l;
      uz /= l;
      const side = e.width / 2 + cfg.kerb;
      out.push({
        node,
        x: nx + ux * cfg.setback + uz * side,
        y: p[i * 3 + 1] ?? 0,
        z: nz + uz * cfg.setback - ux * side,
        // Models face -Z; the crowd material's yaw turns local -Z to (-sin yaw, -cos yaw).
        yaw: Math.atan2(-ux, -uz),
        group: signalGroup(nav, node, -ux, -uz),
      });
    }
  }
  return out;
}

/** Packed colours of the red / amber / green lamp slots (crowd material parts 0–2) when `lit` is showing. */
export function lampColors(lit: SignalLamp, cfg = SIGNAL_HEADS): [number, number, number] {
  const c = (k: SignalLamp): number => {
    const [r, g, b] = cfg.lamps[k];
    const f = k === lit ? 1 : cfg.dim;
    return packColor(r * f, g * f, b * f);
  };
  return [c('red'), c('amber'), c('green')];
}

const HOUSING = { part: Part.fixed, color: [0.07, 0.075, 0.08] as const };
const POLE = { part: Part.fixed, color: [0.32, 0.33, 0.34] as const };

/** Pole and a 3-lamp housing on top, facing -Z (24 triangles plus a 6-sided pole). */
function housingGeometry(h: number): BufferGeometry {
  const k = new MeshKit();
  k.frustum(0, 0, 0, h, 0.07, 0.06, 6, POLE);
  k.box(0, 0, h, h + 0.95, 0.17, 0.12, HOUSING);
  return k.build();
}

/** Three lamp faces just in front of the housing, colour slots 0 (red, top), 1 (amber), 2 (green). */
function lampGeometry(h: number): BufferGeometry {
  const k = new MeshKit();
  for (let s = 0; s < 3; s++) {
    const y = h + 0.8 - s * 0.3;
    k.box(0, -0.125, y - 0.1, y + 0.1, 0.1, 0.012, { part: s });
  }
  return k.build();
}

/**
 * Signal heads of the loaded signalised junctions: housings in one instanced draw, lamps in another whose colours
 * follow the traffic system's fixed-time plan (read, never simulated here). Rebuilt when the nav graph changes.
 */
export class SignalHeads {
  private readonly housings: InstanceBatch;
  private readonly lamps: InstanceBatch;
  private heads: SignalHeadPlacement[] = [];
  private shown: SignalLamp[] = [];
  private builtFor = -1;
  /** A static cylinder per pole (heads exist only for loaded chunks, so the count stays small). */
  private poles: Collider[] = [];

  constructor(
    root: Group,
    housingMaterial: Material,
    lampMaterial: Material,
    private readonly physics: Physics,
  ) {
    const cap = SIGNAL_HEADS.capacity;
    this.housings = new InstanceBatch(housingGeometry(SIGNAL_HEADS.poleHeight), housingMaterial, cap);
    this.lamps = new InstanceBatch(lampGeometry(SIGNAL_HEADS.poleHeight), lampMaterial, cap);
    this.housings.mesh.name = 'signalHeads';
    this.lamps.mesh.name = 'signalLamps';
    this.lamps.mesh.castShadow = false;
    root.add(this.housings.mesh, this.lamps.mesh);
  }

  update(nav: NavWorld, clock: number): void {
    if (nav.version !== this.builtFor) this.rebuild(nav);
    const col = this.lamps.colA;
    for (let i = 0; i < this.heads.length; i++) {
      const h = this.heads[i] as SignalHeadPlacement;
      const lit = signalLamp(clock, h.node, h.group);
      if (this.shown[i] === lit) continue;
      this.shown[i] = lit;
      const [r, a, g] = lampColors(lit);
      col.setXYZ(i, r, a, g);
      col.needsUpdate = true;
    }
  }

  private rebuild(nav: NavWorld): void {
    this.builtFor = nav.version;
    for (const b of [this.housings, this.lamps]) while (b.count > 0) b.swapRemove(b.count - 1);
    // ponytail: capacity cap drops approaches past it; raise SIGNAL_HEADS.capacity if loaded junctions ever exceed it.
    this.heads = signalHeadPlacements(nav).slice(0, SIGNAL_HEADS.capacity);
    this.shown = [];
    this.dropPoles();
    const R = this.physics.rapier;
    const { radius, height } = PROP_COLLIDERS.signalPole;
    for (const h of this.heads) {
      const desc = R.ColliderDesc.cylinder(height / 2, radius).setTranslation(h.x, h.y + height / 2, h.z);
      const pole = this.physics.world.createCollider(desc);
      this.physics.metal.add(pole.handle);
      this.poles.push(pole);
    }
    for (const [i, h] of this.heads.entries()) {
      this.housings.add([]);
      this.lamps.add([]);
      this.housings.set(i, h.x, h.y, h.z, h.yaw, 1, 0, 0, 0);
      this.lamps.set(i, h.x, h.y, h.z, h.yaw, 1, 0, 0, 0);
    }
    this.housings.commit();
    this.lamps.commit();
  }

  private dropPoles(): void {
    for (const c of this.poles) {
      this.physics.metal.delete(c.handle);
      this.physics.world.removeCollider(c, false);
    }
    this.poles = [];
  }

  dispose(): void {
    this.dropPoles();
    this.housings.dispose();
    this.lamps.dispose();
  }
}
