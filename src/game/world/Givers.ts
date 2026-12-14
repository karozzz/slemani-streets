import {
  AdditiveBlending,
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  type Material,
  type Object3D,
} from 'three/webgpu';
import { GIVERS, MISSION_REACH, type Giver, type Stage, type Target } from '../../content/missions';
import { CROWD_LOD } from '../../content/pedestrians';
import { packColor } from '../../engine/render/InstanceBatch';
import type { TierId } from '../../engine/render/QualityTiers';
import { createPedestrianGeometry } from '../factories/createPedestrianGeometry';
import { createPedestrianLowGeometry } from '../factories/createPedestrianLowGeometry';
import { stagedSpot } from '../systems/Missions';
import { LodBatch, type LodRules } from './LodBatch';
import { encodeGait } from './CrowdMaterial';

type Resolve = (t: Target) => { x: number; y: number; z: number } | null;

/** A giver walking along with the player (feet position of the player). */
export interface CompanionRequest {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface Placed {
  readonly giver: Giver;
  readonly batch: LodBatch;
  readonly marker: Mesh;
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
  placed: boolean;
}

const HIDDEN_Y = -500;
/** Vertical reach (m) within which a giver inside a room is in the player's room. */
const INSIDE_DY = 6;
/** Givers turn to face the player inside this distance (m). */
const FACE_DISTANCE = 7;
/** Staged cast turn to the player from farther away, so a group around a fire is already facing them. */
const STAGE_FACE_DISTANCE = 40;

/**
 * Job givers (GDD §6.9): people standing at their spot on the street or inside a room, turning to the player when
 * near, with an amber diamond over those who have work. Plus the objective beacon — a tall soft light column at the
 * current mission target.
 */
export class Givers {
  private readonly people: Placed[] = [];
  private readonly beacon: Mesh;
  private time = 0;
  /** The giver currently walking with the player, and where they are. */
  /** Stages in force (cast placed away from their usual spot by the running mission), by giver id. */
  private stages: ReadonlyMap<string, Stage> = new Map();
  private stageSource: readonly Stage[] | null = null;
  private follow: { id: string; x: number; y: number; z: number; yaw: number; amp: number } | null = null;

  constructor(
    root: Object3D,
    material: Material,
    private readonly resolve: Resolve,
  ) {
    const markerGeo = new OctahedronGeometry(0.22, 0);
    const markerMat = new MeshStandardMaterial({ color: 0xe2a53a, emissive: 0xb07010, roughness: 0.4 });
    for (const giver of GIVERS) {
      const batch = new LodBatch(
        createPedestrianGeometry(giver.outfit),
        createPedestrianLowGeometry(giver.outfit),
        material,
        1,
        this.lodRules('high'),
      );
      batch.object.name = `giver_${giver.id}`;
      const c = giver.colors;
      const pack = (v: readonly [number, number, number]): number => packColor(v[0], v[1], v[2]);
      batch.add([
        pack(c.skin),
        pack(c.hair),
        pack(c.top),
        pack(c.bottom),
        pack(c.shoes),
        pack(c.accent),
        pack(c.headwear),
        0,
      ]);
      batch.set(0, 0, HIDDEN_Y, 0, 0, 1, 0, 0, 0);
      batch.commit();
      root.add(batch.object);
      const marker = new Mesh(markerGeo, markerMat);
      marker.position.set(0, HIDDEN_Y, 0);
      root.add(marker);
      this.people.push({
        giver,
        batch,
        marker,
        x: 0,
        y: HIDDEN_Y,
        z: 0,
        yaw: 0,
        phase: Math.random() * 6,
        placed: false,
      });
    }
    this.beacon = new Mesh(
      new CylinderGeometry(0.9, 0.9, 60, 16, 1, true).translate(0, 30, 0),
      new MeshBasicMaterial({
        color: 0xffc04a,
        transparent: true,
        opacity: 0.22,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.beacon.name = 'objective_beacon';
    this.beacon.frustumCulled = false;
    this.beacon.position.set(0, HIDDEN_Y, 0);
    root.add(this.beacon);
  }

  /** Givers are detailed whenever the player is close enough to talk, whatever the tier's crowd rule. */
  setTier(tier: TierId): void {
    for (const p of this.people) p.batch.setRules(this.lodRules(tier));
  }

  private lodRules(tier: TierId): LodRules {
    const lod = CROWD_LOD[tier];
    return { near: Math.max(lod.near, CROWD_LOD.giverNear), hysteresis: CROWD_LOD.hysteresis, castShadowNear: true };
  }

  /**
   * The mission's current stages. Staged givers stand at their staged spot (facing the player) instead of their usual
   * one; with none (mission over or aborted) everyone is back home. Cheap to call every frame with the same array.
   */
  setStages(stages: readonly Stage[]): void {
    if (stages === this.stageSource) return;
    this.stageSource = stages;
    const map = new Map<string, Stage>();
    for (const st of stages) map.set(st.who, st);
    this.stages = map;
  }

  /**
   * Places givers (once their spot exists), turns them to the player, shows markers for `withWork`. `companion`
   * walks along with the player instead of standing at their spot (back at the spot once released).
   */
  update(
    dt: number,
    px: number,
    py: number,
    pz: number,
    withWork: ReadonlySet<string>,
    objective: { x: number; y: number; z: number } | null,
    companion: CompanionRequest | null = null,
  ): void {
    this.time += dt;
    if (!companion || this.follow?.id !== companion.id) this.follow = null;
    for (const p of this.people) {
      if (companion && p.giver.id === companion.id && p.placed) {
        p.batch.object.visible = true;
        this.walkAlong(p, companion, dt);
        continue;
      }
      const stage = this.stages.get(p.giver.id);
      const anchor = this.resolve(stage ? stage.at : p.giver.at);
      const at = anchor && stage ? stagedSpot(anchor, stage) : anchor;
      if (at) {
        p.x = at.x;
        p.y = at.y;
        p.z = at.z;
        p.placed = true;
      }
      if (!p.placed) continue;
      const d = Math.hypot(px - p.x, pz - p.z);
      // Out of draw range, or in a room under the street while the player is not down there: nothing to see.
      p.batch.object.visible =
        d < CROWD_LOD.singleDrawDistance &&
        ('interior' in (stage ? stage.at : p.giver.at) ? Math.abs(py - p.y) < INSIDE_DY : true);
      if (d < (stage ? STAGE_FACE_DISTANCE : FACE_DISTANCE)) {
        const want = Math.atan2(-(px - p.x), -(pz - p.z));
        let delta = want - p.yaw;
        delta = Math.atan2(Math.sin(delta), Math.cos(delta));
        p.yaw += delta * Math.min(1, dt * 4);
      }
      p.phase += dt * 0.6;
      // Idle: a slight sway (small gait amplitude, slow phase).
      p.batch.setViewer(px, pz);
      p.batch.set(0, p.x, p.y, p.z, p.yaw, 1, p.phase, encodeGait(0.06, 'none'), 0);
      p.batch.commit();
      const show = withWork.has(p.giver.id);
      p.marker.position.set(p.x, show ? p.y + 2.25 + Math.sin(this.time * 2.4) * 0.08 : HIDDEN_Y, p.z);
      p.marker.rotation.y = this.time * 1.8;
    }
    if (objective) {
      this.beacon.position.set(objective.x, objective.y, objective.z);
      const s = 1 + Math.sin(this.time * 3) * 0.06;
      this.beacon.scale.set(s, 1, s);
    } else {
      this.beacon.position.set(0, HIDDEN_Y, 0);
    }
  }

  /** Keeps the companion a step behind the player, walking when they walk; snaps over after doors and jumps. */
  private walkAlong(p: Placed, c: CompanionRequest, dt: number): void {
    const f = this.follow ?? { id: c.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw, amp: 0 };
    this.follow = f;
    const dx = c.x - f.x;
    const dz = c.z - f.z;
    const d = Math.hypot(dx, dz);
    const gap = MISSION_REACH.companionGap;
    if (d > MISSION_REACH.companionSnap || Math.abs(c.y - f.y) > 3) {
      // Through a door or far behind: appear at the player's side.
      const ux = d > 0.01 ? dx / d : 1;
      const uz = d > 0.01 ? dz / d : 0;
      f.x = c.x - ux * gap + uz * 0.6;
      f.z = c.z - uz * gap - ux * 0.6;
      f.amp = 0;
    } else if (d > gap) {
      const speed = Math.min(6.5, (d - gap) * 2.6);
      f.x += (dx / d) * speed * dt;
      f.z += (dz / d) * speed * dt;
      f.yaw = Math.atan2(-dx, -dz);
      f.amp = Math.min(1.2, 0.4 + speed * 0.18);
      p.phase += ((speed * dt) / 1.4) * Math.PI * 2;
    } else {
      f.amp = 0;
      const want = Math.atan2(-dx, -dz);
      let delta = want - f.yaw;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      f.yaw += delta * Math.min(1, dt * 4);
    }
    f.y += (c.y - f.y) * Math.min(1, dt * 10);
    p.batch.setViewer(c.x, c.z);
    p.batch.set(0, f.x, f.y, f.z, f.yaw, 1, p.phase, encodeGait(f.amp, 'none'), 0);
    p.batch.commit();
    p.marker.position.set(0, HIDDEN_Y, 0);
  }

  /** The giver within `radius` of (x, y, z), or null. */
  near(x: number, y: number, z: number, radius: number): Giver | null {
    let best: Placed | null = null;
    let bestD = radius;
    for (const p of this.people) {
      if (!p.placed || Math.abs(p.y - y) > 3) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best?.giver ?? null;
  }

  /**
   * Where a giver stands right now (null when they aren't placed in the world). A staged giver is reported at their
   * staged spot even before the next frame has moved them there.
   */
  positionOf(id: string): { x: number; y: number; z: number } | null {
    const stage = this.stages.get(id);
    if (stage) {
      const anchor = this.resolve(stage.at);
      if (anchor) return stagedSpot(anchor, stage);
    }
    const p = this.people.find((q) => q.giver.id === id);
    return p && p.placed ? { x: p.x, y: p.y, z: p.z } : null;
  }

  /** Placed giver positions (map blips). */
  positions(): Array<{ id: string; x: number; z: number }> {
    return this.people.filter((p) => p.placed).map((p) => ({ id: p.giver.id, x: p.x, z: p.z }));
  }
}
