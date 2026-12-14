import { BoxGeometry, Group, Mesh, MeshStandardMaterial, OctahedronGeometry } from 'three/webgpu';
import { EVENT_LOOKS, STREET_EVENT_TUNING, type EventPerson, type StreetEventKind } from '../../content/streetEvents';
import type { StatId } from '../../content/features';
import { CROWD_LOD } from '../../content/pedestrians';
import { LANDMARKS } from '../../content/landmarks';
import { landmarkZones, quietZones } from '../combat/noWeaponZones';
import { packColor } from '../../engine/render/InstanceBatch';
import { createPedestrianGeometry } from '../factories/createPedestrianGeometry';
import { createPedestrianLowGeometry } from '../factories/createPedestrianLowGeometry';
import { gameCommands, gameStore, type MapPoint } from '../state/GameStore';
import { encodeGait } from '../world/CrowdMaterial';
import { LodBatch } from '../world/LodBatch';
import { mulberry32 } from '../world/dressingPlacement';
import { featureStore } from './featureStore';
import type { FeatureHost } from './host';
import {
  StreetEventDirector,
  type EventPhase,
  type EventPlayer,
  type EventSink,
  type Spot,
} from './streetEventDirector';

const HIDDEN_Y = -500;
const PERSONS: readonly EventPerson[] = ['elder', 'shopkeeper'];
/** Marker height over a lying wallet (m). */
const WALLET_MARKER_LIFT = 0.95;

interface PersonView {
  readonly batch: LodBatch;
  yaw: number;
  phase: number;
  shown: boolean;
}

/**
 * "Kindness on the street" in the world (FEATURE_GAP #6): owns the director, up to two people (an elder in rank u
 * choxa, a shopkeeper), the lost wallet and the teal marker. Everything is hidden under the ground when unused and
 * nothing allocates per frame. The sink applies results through the host and the feature hub.
 */
export class StreetEvents implements EventSink {
  readonly director: StreetEventDirector;
  private readonly people: Record<EventPerson, PersonView>;
  private readonly wallet = new Group();
  private readonly marker: Mesh;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private time = 0;
  private speechId = 0;
  private reported = '';
  /** The waypoint this feature set, so only that one is cleared again. */
  private mine: MapPoint | null = null;

  constructor(
    private readonly host: FeatureHost,
    private readonly record: (id: StatId, amount: number) => void,
    seed: number,
  ) {
    const zones = quietZones(
      landmarkZones(LANDMARKS, (lat, lon) => host.toWorld(lat, lon)),
      STREET_EVENT_TUNING.quietMargin,
    );
    this.director = new StreetEventDirector(host, this, zones, mulberry32(seed));
    const rules = { near: CROWD_LOD.giverNear, hysteresis: CROWD_LOD.hysteresis, castShadowNear: true };
    const make = (person: EventPerson): PersonView => {
      const look = EVENT_LOOKS[person];
      const batch = new LodBatch(
        createPedestrianGeometry(look.outfit),
        createPedestrianLowGeometry(look.outfit),
        host.humanMaterial,
        1,
        rules,
      );
      batch.object.name = `street_event_${person}`;
      // Nobody stands there until an event shows them; the parked instance must not cost a draw.
      batch.object.visible = false;
      const c = look.colors;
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
      host.root.add(batch.object);
      this.disposables.push(batch);
      return { batch, yaw: 0, phase: Math.random() * 6, shown: false };
    };
    this.people = { elder: make('elder'), shopkeeper: make('shopkeeper') };

    const markerGeo = new OctahedronGeometry(0.22, 0);
    const markerMat = new MeshStandardMaterial({ color: 0x2fb8b0, emissive: 0x137a74, roughness: 0.4 });
    this.marker = new Mesh(markerGeo, markerMat);
    this.marker.name = 'street_event_marker';
    this.marker.position.set(0, HIDDEN_Y, 0);
    host.root.add(this.marker);

    const leather = new MeshStandardMaterial({ color: 0x6b4226, roughness: 0.8 });
    const band = new MeshStandardMaterial({ color: 0xc9a56b, roughness: 0.7 });
    const body = new Mesh(new BoxGeometry(0.2, 0.04, 0.13), leather);
    const strap = new Mesh(new BoxGeometry(0.2, 0.045, 0.03), band);
    this.wallet.add(body, strap);
    this.wallet.name = 'street_event_wallet';
    this.wallet.position.set(0, HIDDEN_Y, 0);
    host.root.add(this.wallet);
    this.disposables.push(markerGeo, markerMat, leather, band, body.geometry, strap.geometry);
  }

  step(dt: number, w: EventPlayer): void {
    this.director.step(dt, w);
  }

  /** Probe / e2e: starts an event of `kind` right now. */
  force(kind: StreetEventKind, w: EventPlayer): boolean {
    return this.director.force(kind, w);
  }

  get probe(): { kind: StreetEventKind | null; phase: EventPhase; at: Spot | null; first: Spot | null } {
    const d = this.director;
    return {
      kind: d.kind,
      phase: d.phase,
      at: d.phase === 'carry' ? d.target : null,
      first: d.phase === 'seek' ? d.first : null,
    };
  }

  render(dt: number, px: number, pz: number): void {
    this.time += dt;
    const d = this.director;
    for (const person of PERSONS) this.drawPerson(person, d.figure(person), dt, px, pz);
    const wallet = d.wallet();
    if (wallet) {
      this.wallet.position.set(
        wallet.x,
        wallet.y + STREET_EVENT_TUNING.walletLift + Math.sin(this.time * 2.2) * STREET_EVENT_TUNING.bob,
        wallet.z,
      );
      this.wallet.rotation.y = this.time * 0.9;
    } else if (this.wallet.position.y !== HIDDEN_Y) this.wallet.position.set(0, HIDDEN_Y, 0);
    const at = d.markerSpot();
    if (at) {
      const lift = wallet ? WALLET_MARKER_LIFT : STREET_EVENT_TUNING.markerLift;
      this.marker.position.set(at.x, at.y + lift + Math.sin(this.time * 2.4) * 0.08, at.z);
      this.marker.rotation.y = this.time * 1.8;
    } else if (this.marker.position.y !== HIDDEN_Y) this.marker.position.set(0, HIDDEN_Y, 0);
  }

  private drawPerson(person: EventPerson, at: Spot | null, dt: number, px: number, pz: number): void {
    const v = this.people[person];
    if (!at) {
      if (v.shown) {
        v.batch.set(0, 0, HIDDEN_Y, 0, 0, 1, 0, 0, 0);
        v.batch.commit();
        v.shown = false;
        v.batch.object.visible = false;
      }
      return;
    }
    if (!v.shown) {
      v.shown = true;
      v.batch.object.visible = true;
      v.yaw = Math.atan2(-(px - at.x), -(pz - at.z));
    }
    if (Math.hypot(px - at.x, pz - at.z) < STREET_EVENT_TUNING.faceDistance) {
      const want = Math.atan2(-(px - at.x), -(pz - at.z));
      const delta = Math.atan2(Math.sin(want - v.yaw), Math.cos(want - v.yaw));
      v.yaw += delta * Math.min(1, dt * 4);
    }
    v.phase += dt * 0.6;
    v.batch.setViewer(px, pz);
    v.batch.set(0, at.x, at.y, at.z, v.yaw, 1, v.phase, encodeGait(0.06, 'none'), 0);
    v.batch.commit();
  }

  say(nameKey: string | null, lineKey: string): void {
    this.speechId++;
    featureStore.setState({ eventSpeech: { id: this.speechId, nameKey, lineKey } });
  }

  teaServed(): void {
    const n = this.host.needs();
    if (n.health < n.maxHealth) this.host.heal(n.maxHealth - n.health);
    this.record('teaCups', 1);
  }

  errandStarted(at: Spot): void {
    this.mine = { x: at.x, z: at.z };
    gameCommands.setWaypoint(this.mine);
  }

  errandDone(reward: number): void {
    this.host.addCash(reward);
    this.record('streetHelp', 1);
    this.record('cashEarned', reward);
    this.releaseWaypoint();
  }

  errandEnded(): void {
    this.releaseWaypoint();
  }

  objective(goalKey: string | null, distance: number): void {
    if (goalKey === null) {
      if (this.reported !== '') {
        this.reported = '';
        featureStore.setState({ eventGoal: null });
      }
      return;
    }
    const step = STREET_EVENT_TUNING.reportStepM;
    const rounded = Math.round(distance / step) * step;
    const key = `${goalKey}:${rounded}`;
    if (key === this.reported) return;
    this.reported = key;
    featureStore.setState({ eventGoal: { goalKey, distance: rounded } });
  }

  private releaseWaypoint(): void {
    if (this.mine && gameStore.getState().waypoint === this.mine) gameCommands.setWaypoint(null);
    this.mine = null;
  }

  dispose(): void {
    this.director.cancel();
    for (const person of PERSONS) this.people[person].batch.object.removeFromParent();
    this.wallet.removeFromParent();
    this.marker.removeFromParent();
    for (const d of this.disposables) d.dispose();
    featureStore.setState({ eventGoal: null });
  }
}
