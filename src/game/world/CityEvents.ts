import {
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  SRGBColorSpace,
  type Material,
  type Object3D,
} from 'three/webgpu';
import { CITY_EVENTS, type CityEvent } from '../../content/cityEvents';
import { CORE_RADIUS_M, CROWD_LOD } from '../../content/pedestrians';
import { LANDMARKS } from '../../content/landmarks';
import { EVENT_LOOKS, type EventPerson } from '../../content/streetEvents';
import type { TierId } from '../../engine/render/QualityTiers';
import { packColor } from '../../engine/render/InstanceBatch';
import { createPedestrianGeometry } from '../factories/createPedestrianGeometry';
import { createPedestrianLowGeometry } from '../factories/createPedestrianLowGeometry';
import { insideZone, type NoWeaponZone } from '../combat/noWeaponZones';
import { activeEvents, crowdBoost, currentDay, dancing, isActive, parkAt } from '../features/cityCalendar';
import { Bonfire } from './Bonfire';
import { encodeGait, gaitAmp, gaitStride, HIP_HEIGHT } from './CrowdMaterial';
import { LodBatch } from './LodBatch';
import { mulberry32 } from './dressingPlacement';
import { disposeObject } from '../../engine/render/disposeObject';

const C = CITY_EVENTS;
const TAU = Math.PI * 2;
const LOOKS: readonly EventPerson[] = ['elder', 'shopkeeper'];
/** Seconds between calendar checks and ground re-samples (the ground streams in after the props appear). */
const CHECK_SECONDS = 1;

interface Site {
  readonly x: number;
  readonly z: number;
  y: number;
}

/** Kurdistan flag (CLAUDE.md §11): red / white / green stripes, a golden 21-ray sun centred; 3:2. */
function flagTexture(): CanvasTexture {
  const w = 192;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('CityEvents: no 2D canvas context for the flag');
  const stripes = ['#ed2024', '#ffffff', '#278e43'];
  stripes.forEach((c, i) => {
    g.fillStyle = c;
    g.fillRect(0, (i * h) / 3, w, h / 3);
  });
  const cx = w / 2;
  const cy = h / 2;
  const outer = h * 0.29;
  const inner = h * 0.17;
  g.fillStyle = '#febd11';
  g.beginPath();
  for (let i = 0; i < 42; i++) {
    const a = (i * Math.PI) / 21 - Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  g.beginPath();
  g.arc(cx, cy, h * 0.15, 0, TAU);
  g.fill();
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * The city events calendar in the world: the crowd boost where the player is, Friday picnic blankets, and Newroz
 * (flags on poles, dancing circles in the existing walk pose, bonfires and steady festive bulbs at night). Props are
 * built on first need and hidden when their event is off; flags have no collider or damage response (CLAUDE.md §11).
 */
export class CityEvents {
  /** Crowd factor and least group chance where the player is (read by `CityLife.update`). */
  readonly boost = { people: 1, groups: 0 };
  private active: CityEvent[] = [];
  private readonly sites: Site[];
  private readonly parks: Array<{ id: string; x: number; z: number }>;
  private readonly root = new Group();
  private flags: Group | null = null;
  private bulbs: InstancedMesh | null = null;
  private blankets: InstancedMesh | null = null;
  private fires: Bonfire[] = [];
  private dancers: LodBatch[] = [];
  private check = Infinity;
  private time = 0;
  private dancePhase = 0;

  constructor(
    parent: Object3D,
    private readonly humanMaterial: Material,
    toLocal: (lat: number, lon: number) => { x: number; z: number },
    private readonly ground: (x: number, z: number) => number,
    quiet: readonly NoWeaponZone[],
    private tier: TierId,
  ) {
    this.root.name = 'city_events';
    parent.add(this.root);
    this.sites = C.sites.map((s) => ({ ...toLocal(s.lat, s.lon), y: 0 })).filter((s) => !insideZone(quiet, s.x, s.z));
    const ids = new Set(C.events.flatMap((e) => e.parks));
    this.parks = LANDMARKS.filter((l) => ids.has(l.id) && l.expected).map((l) => {
      const e = l.expected as { lat: number; lon: number };
      return { id: l.id, ...toLocal(e.lat, e.lon) };
    });
  }

  /** The active events (refreshed about once a second). */
  get events(): readonly CityEvent[] {
    return this.active;
  }

  update(dt: number, hour: number, px: number, pz: number): void {
    this.time += dt;
    this.check += dt;
    if (this.check >= CHECK_SECONDS) {
      this.check = 0;
      this.active = activeEvents(currentDay(), hour);
      for (const s of this.sites) s.y = this.ground(s.x, s.z);
      this.applyProps(hour);
      // Once a second with the calendar check: per frame it allocated a result object for a value that barely moves.
      const b = crowdBoost(this.active, parkAt(this.parks, px, pz, C.parkRadius), Math.hypot(px, pz) < CORE_RADIUS_M);
      this.boost.people = b.people;
      this.boost.groups = b.groups;
    }
    if (this.dancers.length > 0 && this.dancers[0]?.object.visible) this.moveDancers(dt, px, pz);
  }

  /** Re-checks the calendar now (photo mode scrubs the hour while the sim, and so `update`, is held). */
  refresh(hour: number, px: number, pz: number): void {
    this.check = Infinity;
    this.update(0, hour, px, pz);
  }

  dispose(): void {
    for (const f of this.fires) f.dispose();
    for (const d of this.dancers) {
      d.object.removeFromParent();
      d.dispose();
    }
    this.fires = [];
    this.dancers = [];
    const flagMap = (this.flags?.children[0]?.children[1] as Mesh | undefined)?.material;
    if (flagMap instanceof MeshStandardMaterial) flagMap.map?.dispose();
    this.root.removeFromParent();
    disposeObject(this.root, { materials: true });
    this.flags = this.bulbs = this.blankets = null;
  }

  setTier(tier: TierId): void {
    if (tier === this.tier) return;
    this.tier = tier;
    for (const f of this.fires) f.dispose();
    this.fires = [];
    this.check = Infinity;
  }

  private applyProps(hour: number): void {
    const newroz = isActive(this.active, 'newroz');
    const night = isActive(this.active, 'newroz_night');
    const picnic = isActive(this.active, 'friday_picnic');
    if (newroz) this.ensureFlags();
    if (this.flags) this.flags.visible = newroz;
    if (night) this.ensureBulbs();
    if (this.bulbs) this.bulbs.visible = night;
    if (picnic) this.ensureBlankets();
    if (this.blankets) this.blankets.visible = picnic;
    if (night && this.fires.length === 0) {
      this.fires = this.sites.map(() => {
        const f = new Bonfire(this.tier);
        this.root.add(f.root);
        return f;
      });
    } else if (!night && this.fires.length > 0) {
      for (const f of this.fires) f.dispose();
      this.fires = [];
    }
    this.fires.forEach((f, i) => {
      const s = this.sites[i] as Site;
      const x = s.x + C.fireOffset;
      f.place(x, this.ground(x, s.z), s.z);
    });
    const dance = newroz && dancing(hour);
    if (dance) this.ensureDancers();
    for (const d of this.dancers) d.object.visible = dance;
    this.placeStatic();
  }

  /** Flags follow their site's ground height (bulbs and blankets sample it when built). */
  private placeStatic(): void {
    for (const [i, s] of this.sites.entries()) {
      const g = this.flags?.children[i];
      if (g) g.position.set(s.x, s.y, s.z);
    }
  }

  private ensureFlags(): void {
    if (this.flags) return;
    this.flags = new Group();
    this.flags.name = 'newroz_flags';
    const pole = new CylinderGeometry(0.05, 0.06, C.flagHeight, 6);
    pole.translate(0, C.flagHeight / 2, 0);
    const poleMat = new MeshStandardMaterial({ color: 0xb8bcc0, metalness: 0.6, roughness: 0.4 });
    const cloth = new PlaneGeometry(1.5, 1);
    cloth.translate(0.78, C.flagHeight - 0.55, 0);
    const clothMat = new MeshStandardMaterial({ map: flagTexture(), side: DoubleSide, roughness: 0.85 });
    for (const [si] of this.sites.entries()) {
      const site = new Group();
      for (let i = 0; i < C.flagsPerSite; i++) {
        const a = (i / Math.max(1, C.flagsPerSite)) * TAU + si;
        const p = new Mesh(pole, poleMat);
        const f = new Mesh(cloth, clothMat);
        p.position.set(Math.cos(a) * C.flagRing, 0, Math.sin(a) * C.flagRing);
        f.position.copy(p.position);
        site.add(p, f);
      }
      this.flags.add(site);
    }
    this.root.add(this.flags);
  }

  private ensureBulbs(): void {
    if (this.bulbs) return;
    const colors = [new Color(0xff4a3a), new Color(0xfff4d8), new Color(0x46d36a), new Color(0xffc93a)];
    const m = new InstancedMesh(
      new SphereGeometry(0.09, 6, 4),
      new MeshBasicMaterial({ color: 0xffffff }),
      Math.max(1, this.sites.length * C.bulbs),
    );
    m.name = 'newroz_bulbs';
    const mat = new Matrix4();
    let n = 0;
    for (const s of this.sites) {
      for (let i = 0; i < C.bulbs; i++) {
        const a = (i / C.bulbs) * TAU;
        // a gentle sag between every fourth bulb, as if strung between posts
        const sag = 0.35 * Math.sin(((i % 4) / 4) * Math.PI);
        const x = s.x + Math.cos(a) * C.bulbRing;
        const z = s.z + Math.sin(a) * C.bulbRing;
        m.setMatrixAt(n, mat.makeTranslation(x, this.ground(x, z) + C.bulbHeight - sag, z));
        m.setColorAt(n, colors[i % colors.length] as Color);
        n++;
      }
    }
    m.count = n;
    m.frustumCulled = false;
    this.bulbs = m;
    this.root.add(m);
  }

  private ensureBlankets(): void {
    if (this.blankets) return;
    const colors = [0x8c2a2a, 0x2a5a8c, 0xc9a24a, 0x3f7a4a, 0x7a3f6e].map((c) => new Color(c));
    const m = new InstancedMesh(
      new BoxGeometry(2, 0.03, 1.5),
      new MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }),
      Math.max(1, this.sites.length * C.blankets),
    );
    m.name = 'picnic_blankets';
    const rnd = mulberry32(0x9e1c);
    const mat = new Matrix4();
    let n = 0;
    for (const s of this.sites) {
      for (let i = 0; i < C.blankets; i++) {
        const a = rnd() * TAU;
        const r = C.blanketSpread[0] + rnd() * (C.blanketSpread[1] - C.blanketSpread[0]);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        mat.makeRotationY(rnd() * Math.PI).setPosition(x, this.ground(x, z) + 0.02, z);
        m.setMatrixAt(n, mat);
        m.setColorAt(n, colors[i % colors.length] as Color);
        n++;
      }
    }
    m.count = n;
    this.blankets = m;
    this.root.add(m);
  }

  private ensureDancers(): void {
    if (this.dancers.length > 0) return;
    const per = Math.ceil(C.dancers / 2);
    const rules = { near: CROWD_LOD.giverNear, hysteresis: CROWD_LOD.hysteresis, castShadowNear: true };
    for (const person of LOOKS) {
      const look = EVENT_LOOKS[person];
      const batch = new LodBatch(
        createPedestrianGeometry(look.outfit),
        createPedestrianLowGeometry(look.outfit),
        this.humanMaterial,
        this.sites.length * per,
        rules,
      );
      batch.object.name = `newroz_dancers_${person}`;
      const c = look.colors;
      const pack = (v: readonly [number, number, number]): number => packColor(v[0], v[1], v[2]);
      for (let i = 0; i < this.sites.length * per; i++) {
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
      }
      this.root.add(batch.object);
      this.dancers.push(batch);
    }
  }

  /** Dancers walk slowly round their circle, men and women alternating, facing along it (dabke-style line). */
  private moveDancers(dt: number, px: number, pz: number): void {
    const amp = gaitAmp(C.danceSpeed);
    this.dancePhase = (this.dancePhase + ((C.danceSpeed * dt) / gaitStride(amp, HIP_HEIGHT)) * TAU) % TAU;
    const turn = (this.time * C.danceSpeed) / C.circleRadius;
    const gait = encodeGait(amp, 'none');
    for (const [li, batch] of this.dancers.entries()) {
      batch.setViewer(px, pz);
      let n = 0;
      for (const s of this.sites) {
        for (let k = 0; k < Math.ceil(C.dancers / 2); k++) {
          const a = turn + ((k * 2 + li) / C.dancers) * TAU;
          const x = s.x + Math.cos(a) * C.circleRadius;
          const z = s.z + Math.sin(a) * C.circleRadius;
          // forward is (−sin yaw, −cos yaw): face the direction of travel round the circle
          const yaw = Math.atan2(Math.sin(a), -Math.cos(a));
          batch.set(n++, x, s.y, z, yaw, 1, this.dancePhase + k * 0.4, gait, 0);
        }
      }
      batch.commit();
    }
  }
}
