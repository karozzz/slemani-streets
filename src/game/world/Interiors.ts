import type * as RAPIER from '@dimforge/rapier3d';
import {
  BoxGeometry,
  BufferGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  type Material,
  type Object3D,
} from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  INTERIORS,
  INTERIOR_TUNING,
  interiorOpen,
  type Interior,
  type InteriorKind,
  type SpotName,
} from '../../content/interiors';
import { CROWD_LOD, OUTFITS } from '../../content/pedestrians';
import { rng } from '../features/dominoes';
import { outfitColors } from '../systems/CityLife';
import { createPedestrianGeometry } from '../factories/createPedestrianGeometry';
import { createPedestrianLowGeometry } from '../factories/createPedestrianLowGeometry';
import { SIT_DROP, encodeGait } from './CrowdMaterial';
import { LodBatch } from './LodBatch';
import type { Projection } from '../../engine/geo/projection';
import type { Physics } from '../../engine/physics/Physics';
import { createInteriorMesh, disposeInteriorMesh } from '../factories/createInteriorMesh';

/**
 * Enterable interiors. Each room is a separate procedural mesh `depthBelowGround` metres under its street door, so
 * city streaming never changes when the player goes in. Frames:
 *  - Room-local: origin at the floor centre, door gap at local z = +d/2 facing +Z (see createInteriorMesh).
 *  - World: x east, z south, y up. Compass heading h is the direction the player faces when walking OUT of the
 *    building: outward unit vector (sin h, -cos h). The room is rotated about Y by yaw = PI - h, which maps local +Z
 *    onto that outward vector, and its centre sits d/2 behind the door so the door gap is directly below the street door.
 *  - Pose.yaw uses the on-foot player's convention: forward = (-sin yaw, -cos yaw).
 */

export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface DoorHit {
  id: string;
  kind: 'enter' | 'exit';
}

interface Marker {
  group: Group;
  diamond: Mesh;
  baseY: number;
  phase: number;
}

interface Room {
  holder: Group;
  mesh: Group;
  colliders: RAPIER.Collider[];
  exit: Marker;
  /** Seated patrons (world space, one batch per outfit), placed once on build. */
  patrons: LodBatch[];
}

interface Entry {
  def: Interior;
  /** Rotation of the room (and door markers) about Y: PI - heading. */
  yaw: number;
  /** Outward unit vector in the x/z plane. */
  outX: number;
  outZ: number;
  doorX: number;
  doorZ: number;
  /** Room centre on the x/z plane (door sits at local z = +d/2). */
  cx: number;
  cz: number;
  /** Street ground under the door, null until that chunk has loaded. */
  ground: number | null;
  street: Marker | null;
  room: Room | null;
}

/** Vertical tolerance for `doorNear`: the street door and its exit are 40 m apart, so any value well below that works. */
const DOOR_DY = 4;
const DEG = Math.PI / 180;
/**
 * Placed doors check the ground under them this often (s): a greybox stand-in chunk carries the coarse heightfield,
 * and the real chunk arriving later can put the street metres higher or lower.
 */
const GROUND_RECHECK_S = 1;
/** A ground change smaller than this (m) leaves the door where it is. */
const GROUND_MOVE_M = 0.25;

interface MarkerKit {
  frame: BufferGeometry;
  glass: PlaneGeometry;
  diamond: OctahedronGeometry;
  frameMat: MeshStandardMaterial;
  glassMat: MeshBasicMaterial;
  diamondMat: MeshBasicMaterial;
}

let kit: MarkerKit | null = null;

function markerKit(): MarkerKit {
  if (!kit) {
    const { gapWidth } = INTERIOR_TUNING;
    const w = gapWidth - 0.2;
    const h = INTERIOR_TUNING.gapHeight - 0.1;
    const post = 0.07;
    const parts: BufferGeometry[] = [
      new BoxGeometry(post * 2, h, 0.1).translate(-w / 2, h / 2, 0),
      new BoxGeometry(post * 2, h, 0.1).translate(w / 2, h / 2, 0),
      new BoxGeometry(w + post * 2, post * 2, 0.1).translate(0, h + post, 0),
    ];
    kit = {
      frame: mergeGeometries(parts, false),
      glass: new PlaneGeometry(w - post, h).translate(0, h / 2, 0),
      diamond: new OctahedronGeometry(0.3).scale(1, 1.4, 1),
      frameMat: new MeshStandardMaterial({ color: 0x3a2a10, emissive: 0xffb347, emissiveIntensity: 2 }),
      glassMat: new MeshBasicMaterial({
        color: 0xffc766,
        transparent: true,
        opacity: 0.16,
        side: DoubleSide,
        depthWrite: false,
      }),
      diamondMat: new MeshBasicMaterial({ color: 0xffc766, transparent: true, opacity: 0.85 }),
    };
    for (const p of parts) p.dispose();
  }
  return kit;
}

function makeMarker(diamondY: number, diamondScale: number, phase: number): Marker {
  const k = markerKit();
  const group = new Group();
  const frame = new Mesh(k.frame, k.frameMat);
  const glass = new Mesh(k.glass, k.glassMat);
  const diamond = new Mesh(k.diamond, k.diamondMat);
  diamond.scale.setScalar(diamondScale);
  diamond.position.y = diamondY;
  for (const m of [frame, glass, diamond]) {
    m.castShadow = false;
    m.receiveShadow = false;
  }
  group.add(frame, glass, diamond);
  return { group, diamond, baseY: diamondY, phase };
}

export class Interiors {
  private readonly entries: Entry[];
  private time = 0;
  /** Seconds until placed doors next check the ground under them. */
  private recheckIn = GROUND_RECHECK_S;
  /** Clock hour from the last `update` (street doors with hours lock outside them). */
  private hour = 12;

  constructor(
    private readonly root: Object3D,
    private readonly physics: Physics,
    projection: Projection,
    private readonly groundAt: (x: number, z: number) => number | null,
    defs: readonly Interior[] = INTERIORS,
    /** The crowd's human material; without it rooms have no seated patrons. */
    private readonly patronMaterial: Material | null = null,
  ) {
    this.entries = defs.map((def) => {
      const p = projection.toLocal(def.door.lat, def.door.lon);
      const h = def.door.heading * DEG;
      const outX = Math.sin(h);
      const outZ = -Math.cos(h);
      return {
        def,
        yaw: Math.PI - h,
        outX,
        outZ,
        doorX: p.x,
        doorZ: p.z,
        cx: p.x - outX * (def.size.d / 2),
        cz: p.z - outZ * (def.size.d / 2),
        ground: null,
        street: null,
        room: null,
      } satisfies Entry;
    });
  }

  /**
   * Each frame: places street doors once the ground under them exists, builds a room (and its static colliders)
   * once its door is placed and the player is within `buildRadius`, removes rooms beyond `removeRadius`, and animates
   * the door markers.
   */
  update(dt: number, px: number, py: number, pz: number, hour = this.hour): void {
    this.time += dt;
    this.hour = hour;
    const k = markerKit();
    k.frameMat.emissiveIntensity = 1.8 + 0.6 * Math.sin(this.time * 2.4);
    this.recheckIn -= dt;
    const recheck = this.recheckIn <= 0;
    if (recheck) this.recheckIn = GROUND_RECHECK_S;
    for (const e of this.entries) {
      if (e.ground === null) {
        const g = this.groundAt(e.doorX, e.doorZ);
        if (g === null) continue;
        this.place(e, g);
      } else if (recheck) {
        const g = this.groundAt(e.doorX, e.doorZ);
        if (g !== null && Math.abs(g - e.ground) > GROUND_MOVE_M) this.moveDoor(e, g);
      }
      const dist = Math.hypot(px - e.doorX, pz - e.doorZ);
      if (e.room === null && dist <= INTERIOR_TUNING.buildRadius) this.build(e);
      else if (e.room !== null && dist > INTERIOR_TUNING.removeRadius) this.remove(e);
      if (e.street) {
        e.street.group.visible = interiorOpen(e.def, hour);
        this.animate(e.street);
      }
      if (e.room) {
        // Rooms sit below the street: from outside nothing of them can be seen, so only the room the player is in draws.
        const here = this.contains(e, px, py, pz);
        e.room.holder.visible = here;
        for (const b of e.room.patrons) b.object.visible = here;
        this.animate(e.room.exit);
      }
    }
  }

  doorNear(x: number, y: number, z: number, radius = INTERIOR_TUNING.doorRadius): DoorHit | null {
    let best: DoorHit | null = null;
    let bestDist = radius;
    for (const e of this.entries) {
      if (e.ground === null) continue;
      const dist = Math.hypot(x - e.doorX, z - e.doorZ);
      if (dist > bestDist) continue;
      if (Math.abs(y - e.ground) <= DOOR_DY) {
        if (!interiorOpen(e.def, this.hour)) continue;
        best = { id: e.def.id, kind: 'enter' };
        bestDist = dist;
      } else if (e.room && Math.abs(y - this.floorY(e)) <= DOOR_DY) {
        best = { id: e.def.id, kind: 'exit' };
        bestDist = dist;
      }
    }
    return best;
  }

  /** A street door within reach that is locked at this hour (for the "closed" prompt). */
  lockedDoorNear(x: number, y: number, z: number, radius = INTERIOR_TUNING.doorRadius): boolean {
    return this.lockedDoorAt(x, y, z, radius) !== null;
  }
  /** The room whose street door is within reach and locked at this hour (its hours pick the prompt's time). */
  lockedDoorAt(x: number, y: number, z: number, radius = INTERIOR_TUNING.doorRadius): Interior | null {
    const e = this.entries.find(
      (en) =>
        en.ground !== null &&
        !interiorOpen(en.def, this.hour) &&
        Math.hypot(x - en.doorX, z - en.doorZ) <= radius &&
        Math.abs(y - en.ground) <= DOOR_DY,
    );
    return e?.def ?? null;
  }

  /** Just inside the room, facing in. y is the floor surface. null if the room isn't built. */
  enterPose(id: string): Pose | null {
    const e = this.find(id);
    if (!e?.room) return null;
    const inset = INTERIOR_TUNING.enterInset;
    const p = this.toWorld(e, 0, e.def.size.d / 2 - inset);
    return { x: p.x, y: this.floorY(e), z: p.z, yaw: Math.PI - e.def.door.heading * DEG };
  }

  /** Just outside the street door, facing out (the heading). y is the street ground. null until the door is placed. */
  exitPose(id: string): Pose | null {
    const e = this.find(id);
    if (!e || e.ground === null || !e.room) return null;
    const out = INTERIOR_TUNING.exitOutset;
    return {
      x: e.doorX + e.outX * out,
      y: e.ground,
      z: e.doorZ + e.outZ * out,
      yaw: -e.def.door.heading * DEG,
    };
  }

  /** The interior whose room box contains the point, or null. */
  inside(x: number, y: number, z: number): string | null {
    for (const e of this.entries) if (this.contains(e, x, y, z)) return e.def.id;
    return null;
  }

  private contains(e: Entry, x: number, y: number, z: number): boolean {
    if (e.ground === null) return false;
    const floor = this.floorY(e);
    if (y < floor || y > floor + e.def.size.h) return false;
    const l = this.toLocal(e, x, z);
    return Math.abs(l.x) < e.def.size.w / 2 && Math.abs(l.z) < e.def.size.d / 2;
  }

  /** World position (on the floor) of a named spot, or null if unknown / the room isn't built. */
  spot(id: string, name: string): { x: number; y: number; z: number } | null {
    const e = this.find(id);
    if (!e?.room) return null;
    const s = e.def.spots.find((sp) => sp.name === name);
    if (!s) return null;
    const p = this.toWorld(e, s.x, s.z);
    return { x: p.x, y: this.floorY(e), z: p.z };
  }

  /** The named spot within `radius` of a point inside a built room, with that room's def. */
  spotNear(x: number, y: number, z: number, radius: number): { def: Interior; spot: SpotName } | null {
    const id = this.inside(x, y, z);
    const e = id === null ? undefined : this.find(id);
    if (!e?.room) return null;
    const l = this.toLocal(e, x, z);
    const s = e.def.spots.find((sp) => Math.hypot(sp.x - l.x, sp.z - l.z) <= radius);
    return s ? { def: e.def, spot: s.name } : null;
  }

  /** Street doors placed and unlocked right now, for map blips. */
  openDoors(out: Array<{ x: number; z: number; kind: InteriorKind }>): void {
    for (const e of this.entries) {
      if (e.ground !== null && interiorOpen(e.def, this.hour)) out.push({ x: e.doorX, z: e.doorZ, kind: e.def.kind });
    }
  }

  /** World position of the street door (ground level), or null until placed. */
  doorPosition(id: string): { x: number; y: number; z: number } | null {
    const e = this.find(id);
    if (!e || e.ground === null) return null;
    return { x: e.doorX, y: e.ground, z: e.doorZ };
  }

  /** Removes every room, marker and collider. */
  dispose(): void {
    for (const e of this.entries) {
      this.remove(e);
      if (e.street) {
        this.root.remove(e.street.group);
        e.street = null;
      }
      e.ground = null;
    }
  }

  private find(id: string): Entry | undefined {
    return this.entries.find((e) => e.def.id === id);
  }

  private floorY(e: Entry): number {
    return (e.ground ?? 0) - INTERIOR_TUNING.depthBelowGround;
  }

  /** Room-local (x, z) to world (x, z). */
  private toWorld(e: Entry, lx: number, lz: number): { x: number; z: number } {
    const s = Math.sin(e.yaw);
    const c = Math.cos(e.yaw);
    return { x: e.cx + lx * c + lz * s, z: e.cz - lx * s + lz * c };
  }

  /** World (x, z) to room-local (x, z). */
  private toLocal(e: Entry, x: number, z: number): { x: number; z: number } {
    const dx = x - e.cx;
    const dz = z - e.cz;
    const s = Math.sin(e.yaw);
    const c = Math.cos(e.yaw);
    return { x: dx * c - dz * s, z: dx * s + dz * c };
  }

  /** The street under a door changed: move its marker, and rebuild its room (hung under the street) at the new depth. */
  private moveDoor(e: Entry, ground: number): void {
    e.ground = ground;
    e.street?.group.position.setY(ground);
    this.remove(e);
  }

  private place(e: Entry, ground: number): void {
    e.ground = ground;
    const marker = makeMarker(3, 1, e.doorX * 0.37);
    marker.group.position.set(e.doorX, ground, e.doorZ);
    marker.group.rotation.y = e.yaw;
    this.root.add(marker.group);
    e.street = marker;
  }

  private build(e: Entry): void {
    const floor = this.floorY(e);
    const built = createInteriorMesh(e.def);
    const holder = new Group();
    holder.name = `interior-room:${e.def.id}`;
    holder.position.set(e.cx, floor, e.cz);
    holder.rotation.y = e.yaw;
    holder.add(built.group);

    const exit = makeMarker(Math.min(2.4, e.def.size.h - 0.5), 0.6, e.doorZ * 0.53);
    exit.group.position.set(0, 0, e.def.size.d / 2 - 0.15);
    holder.add(exit.group);
    this.root.add(holder);

    const R = this.physics.rapier;
    const q = { x: 0, y: Math.sin(e.yaw / 2), z: 0, w: Math.cos(e.yaw / 2) };
    const colliders = built.colliders.map((c) => {
      const p = this.toWorld(e, c.x, c.z);
      const desc = R.ColliderDesc.cuboid(c.hx, c.hy, c.hz)
        .setTranslation(p.x, floor + c.y, p.z)
        .setRotation(q)
        .setFriction(0.6);
      return this.physics.world.createCollider(desc);
    });
    e.room = { holder, mesh: built.group, colliders, exit, patrons: this.seatPatrons(e, floor) };
  }

  /** People sitting on the room's stools in the crowd's sit pose (static: they only switch LOD with distance). */
  private seatPatrons(e: Entry, floor: number): LodBatch[] {
    const mat = this.patronMaterial;
    if (!mat || e.def.seats.length === 0) return [];
    const rnd = rng(Math.round(e.doorX * 31 + e.doorZ * 17));
    const sit = encodeGait(0, 'sit', 1);
    const stand = encodeGait(0, 'none');
    return [...new Set(e.def.seats.map((s) => s.outfit))].map((outfitId) => {
      const outfit = OUTFITS.find((o) => o.id === outfitId);
      if (!outfit) throw new Error(`patron outfit ${outfitId} missing from OUTFITS`);
      const seats = e.def.seats.filter((s) => s.outfit === outfitId);
      const batch = new LodBatch(
        createPedestrianGeometry(outfitId),
        createPedestrianLowGeometry(outfitId),
        mat,
        seats.length,
        {
          // Always the detailed mesh: a room is only ever seen from inside it, a few metres away.
          near: INTERIOR_TUNING.removeRadius,
          hysteresis: CROWD_LOD.hysteresis,
          castShadowNear: true,
        },
      );
      batch.object.name = `interior-patrons:${e.def.id}:${outfitId}`;
      // The viewer defaults to the world origin: measured from there, every room but one near it got the cheap mesh.
      batch.setViewer(e.cx, e.cz);
      for (const s of seats) {
        const i = batch.add(outfitColors(outfit, rnd));
        const p = this.toWorld(e, s.x, s.z);
        const y = s.stand ? floor : floor - SIT_DROP;
        batch.set(i, p.x, y, p.z, e.yaw + s.yawDeg * DEG, 1, rnd() * 6, s.stand ? stand : sit, 0);
      }
      batch.commit();
      this.root.add(batch.object);
      return batch;
    });
  }

  private remove(e: Entry): void {
    const room = e.room;
    if (!room) return;
    for (const c of room.colliders) this.physics.world.removeCollider(c, false);
    this.root.remove(room.holder);
    disposeInteriorMesh(room.mesh);
    for (const b of room.patrons) {
      this.root.remove(b.object);
      b.dispose();
    }
    // The exit marker's geometry and materials are the shared kit: only let the renderer drop its RenderObjects.
    room.exit.group.traverse((o) => o.dispatchEvent({ type: 'dispose' }));
    e.room = null;
  }

  private animate(m: Marker): void {
    m.diamond.position.y = m.baseY + Math.sin(this.time * 1.8 + m.phase) * 0.12;
    m.diamond.rotation.y = this.time * 1.2 + m.phase;
  }
}
