import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  Color,
  Frustum,
  Matrix4,
  DirectionalLight,
  Group,
  FogExp2,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Vector3,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import { autoCentreYaw } from './a11y';
import type * as RAPIER from '@dimforge/rapier3d';
import { FrameStats, Loop, TimeScale } from '../engine/core/Loop';
import { createDebugPanel, debugEnabled } from '../engine/debug/DebugPanel';
import { DriveInput, type DriveIntent } from '../engine/input/DriveInput';
import { FootInput, type FootButtons } from '../engine/input/FootInput';
import { virtualControls } from '../engine/input/VirtualControls';
import { FreeFlyInput } from '../engine/input/FreeFlyInput';
import { Physics } from '../engine/physics/Physics';
import { ChaseCamera } from '../engine/render/ChaseCamera';
import { FlyCamera } from '../engine/render/FlyCamera';
import { OrbitCamera } from '../engine/render/OrbitCamera';
import type { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { SharedCsmShadowNode } from '../engine/render/SharedCsmShadowNode';
import { buildProgramsInParallel, PostFX, type ProgramBuilds } from '../engine/render/PostFX';
import { BIG_CASTER_LAYER } from '../engine/render/shadowLayers';
import { InstanceBatch } from '../engine/render/InstanceBatch';
import {
  CROWD_SHARE,
  SHARP_PHONE_MAX_PIXEL_RATIO,
  TIERS,
  effectiveTier,
  initialTier,
  readGpuRenderer,
  sharpPhoneTier,
  tierAfterProbe,
  type QualityTier,
  type TierId,
  type TierOverrides,
} from '../engine/render/QualityTiers';
import { DEFAULT_GOVERNOR, ResolutionGovernor, SHARP_PHONE_GOVERNOR } from '../engine/render/ResolutionGovernor';
import { GamepadInput, padControls } from '../engine/input/GamepadInput';
import { createRenderer, type Backend } from '../engine/render/Renderer';
import { ORBIT_TUNING } from '../content/camera';
import { FEEDBACK_FX, crashDustSize, shakeScale, sparkCount } from '../content/feedbackFx';
import { Sparks } from './fx/Sparks';
import { POSTFX } from '../content/postfx';
import { STREET_DRESSING } from '../content/streetDressing';
import { HAZE, LIGHTING, SUN_DIRECTION, shadowTexel } from '../content/lighting';
import { SURFACE_TEXTURES } from '../content/surfaceTextures';
import { DEFAULT_SPOT, PHOTO_SPOTS } from '../content/photoSpots';
import { CAR_EXIT, takenClass, vehicleClass } from '../content/vehicles';
import { voiceIdFor } from '../content/voices';
import { samplePolyline } from '../engine/nav/NavData';
import { DEFAULT_CHARACTER, NEW_PROGRESS, type Character, type Progress } from '../content/character';
import { splitCast } from '../content/realisticHumans';
import { LocalBackend, SessionEndedError, StorageFullError, type AccountBackend } from './state/Account';
import { FRONT_DOOR } from '../content/frontDoor';
import { UiSfx } from '../engine/audio/UiSfx';
import { speech } from '../engine/audio/Speech';
import { FrontDoorDirector, type DirectorEvent } from './cinematic/FrontDoorDirector';
import type { Pose } from './cinematic/shots';
import { summarize } from './state/guestImport';
import { AIM_TUNING, CREW_BALANCE, PLAYER_BALANCE, weaponDef, type WeaponId } from '../content/combat';
import { aimAssist, type AimAssistResult } from './combat/aimAssist';
import { INTERIORS } from '../content/interiors';
import { PlayerCar } from './PlayerCar';
import { driverHealthAfter, takenCondition } from './vehicles/carCondition';
import { exitStep } from './vehicles/exitRequest';
import { Combat } from './combat/Combat';
import { OnFootPlayer, type FootIntent } from './player/OnFootPlayer';
import type { TakenCar } from './systems/TrafficSystem';
import {
  CHAPTER_CARD_MS,
  gameCommands,
  gameStore,
  liveBlips,
  livePose,
  tipEvents,
  type GameMode,
  type MapPoint,
  type Objective as HudObjective,
  type Prompt,
  type Toast,
  type FlyBlock,
  type WeaponWheelView,
  flyBlockFor,
  travelSpawns,
} from './state/GameStore';
import { PlayerProgress, levelProgress } from './state/PlayerProgress';
import { FeatureHub, type FeatureWorld } from './features/FeatureHub';
import { newMatch } from './features/dominoMatch';
import { livePursuit } from './features/policeCars';
import { workshopView } from './features/modules/workshop';
import { raceCommands, raceHud } from './features/modules/races';
import { screenHold } from './state/screenHold';
import { buzz } from '../engine/input/haptics';
import { SHOP_SPOTS, type ShopKind } from '../content/shops';
import { nearestOnWalks, type WalkPoint } from './features/walkSnap';
import { featureCommands, featureStore, liveCrowdSpots } from './features/featureStore';
import { actionForKey, actionKey } from './features/actions';
import type { CameraPose, FeatureAction, FeaturePrompt } from './features/module';
import { insideZone, landmarkZones, quietZones, type LandmarkZone, type NoWeaponZone } from './combat/noWeaponZones';
import { LANDMARKS } from '../content/landmarks';
import { STREET_EVENT_TUNING } from '../content/streetEvents';
import { PhotoSession } from './features/photoSession';
import { PHOTO_MODE, lookGrade, type PhotoLookId } from '../content/photoMode';
import {
  MISSIONS,
  MISSION_REACH,
  STORY_CHAPTERS,
  giverById,
  speakerById,
  type LatLon,
  type Mission,
  type Target,
} from '../content/missions';
import { pickSpawnPoints } from './systems/Crews';
import { MissionRunner, isPhoneCall, startPoint, type CrewRequest, type MissionEvent } from './systems/Missions';
import { Givers } from './world/Givers';
import { MissionProps } from './world/MissionProps';
import { CityEvents } from './world/CityEvents';
import { Interiors, type DoorHit } from './world/Interiors';
import { saveSettings, type Settings } from './state/Settings';
import { BuildingColliders } from './systems/BuildingColliders';
import { Junctions } from './world/Junctions';
import { StreetDressing } from './world/StreetDressing';
import { STREAMING } from '../content/streaming';
import { loadRealisticModels, type RealisticModel } from './factories/realisticHumans';
import { CityLife } from './systems/CityLife';
import type { PersonThreat } from './systems/WalkerCrowd';
import { GameAudio } from './systems/VehicleAudio';
import { City } from './world/City';
import { loadSurfaceTextures } from './world/SurfaceDetail';
import { nightLightsOn } from './world/nightUniforms';
import { CloudDome, HazeFog, SkyEnvironmentBaker, createSkyNode } from './world/Sky';
import { TimeOfDayRig, type TimeOfDayTargets } from './world/TimeOfDayRig';
import type { Grade } from './world/TimeOfDay';
import { StreetLamps } from './world/TimeOfDayLamps';
import { TIME_OF_DAY } from '../content/timeOfDay';
import { WEATHER } from '../content/weather';
import { Rain } from './fx/Rain';
import { loadBlenderHeads } from './factories/blenderHeads';
import { loadBlenderBodies } from './factories/blenderBodies';
import { OUTFIT_IDS } from './factories/createPedestrianGeometry';
import { initialWeather, stepWeather, type ForcedWeather, type WeatherState } from './systems/weather';
import { WEATHER_UNIFORMS } from './world/weatherUniforms';
import type { ZoneFlag } from '../content/schemas';
import { WEAPON_WHEEL } from '../content/weaponWheel';
import { WHEEL_WEAPONS, accumulatePointer, wheelSegment } from './combat/weaponWheel';

export interface GameOptions {
  readonly canvas: HTMLCanvasElement;
  readonly forceWebGL: boolean;
  readonly forcedTier: TierId | null;
  readonly cityUrl: string;
  readonly startMode: GameMode;
  /** Clock hour the day/night cycle is held at (probes: `?time=`, default `TIME_OF_DAY.probeHour`); null = runs. */
  readonly fixedHour?: number | null;
  /** Weather held fixed (probes: `?weather=`, default clear); null = rain spells come and go. */
  readonly weather?: ForcedWeather;
  /** Debug/quality switch `?chars=real` (ADR-045): the player and part of the crowd use the realistic models. */
  readonly realisticHumans?: boolean;
}

interface MissionMapState {
  readonly missionTarget: MapPoint | null;
  readonly giverBlips: MapPoint[];
  readonly objective: HudObjective | null;
  readonly retry: { titleKey: string; timeLeft: number } | null;
  readonly flyBlock: FlyBlock | null;
  readonly missionActive: boolean;
  readonly storyMission: boolean;
}

/** Structural equality for the small HUD objects published at 10 Hz. */
function sameJson(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** Fog density per tier: Goyzha/Azmar (4–8 km) stay visible, 25 km fades out. */
/** Fog colour = the sky's horizon colour, so far terrain meets the sky without a seam. */
const HAZE_COLOR = new Color(...HAZE);
const TONE_MAPPING = {
  aces: ACESFilmicToneMapping,
  neutral: NeutralToneMapping,
  agx: AgXToneMapping,
} as const;
const PLAYER_CLASS = 'saray_sedan';
/** The sedan's body length (m): the chase camera backs off by a body's length over it. */
const SEDAN_LENGTH_M = 4.55;
/** A crash at least this hard (impact 0..1) buzzes a phone (G07). */
const CRASH_BUZZ_IMPACT = 0.35;
/** Shop camera: distance factor from the current view (closer, to see the clothes). */
const SHOP_CAMERA_ZOOM = 0.55;
/** Feature pickups are placed only once the chunks within this radius (m) are in. */
const PICKUP_SETTLE_RADIUS = 120;
/** Continue lands on a walkway point this close to the saved spot, else on the nearest walk end as before (G04). */
const RESUME_WALK_RADIUS_M = 8;
/** Direction towards the shadow-casting light (sun or moon), written each frame by the day/night cycle. */
const SUN_DIR = new Vector3(...SUN_DIRECTION);
/** The sun light sits this far from the shadow box centre along SUN_DIR (m). */
const SUN_DISTANCE = 400;
/** Fast travel: chunks within this radius of the destination must be in before the screen fades back in. */
const TRAVEL_RADIUS = 320;
/** Shortest fast-travel fade (ms), so arriving never flickers. */
const TRAVEL_MIN_MS = 900;
/** Frames rendered behind the fade after everything is in (shader warm-up, crowd fill). */
const TRAVEL_SETTLE_FRAMES = 12;
/** Per-frame time for building streamed chunks while playing, and when catching up (ms). */
const STREAM_BUDGET_MS = 2;
const URGENT_STREAM_BUDGET_MS = 16;
/** Least time between sky re-bakes while the photo time slider is dragged. */
const SKY_REBAKE_MS = 150;
/** While the scene is covered (loading screen, travel cover, photo-spot hold) nothing is drawn, so chunks build faster. */
const COVERED_STREAM_BUDGET_MS = 40;
/** The loading screen waits at most this long for the start view's programs (ms); the rest builds on first use. */
const PRECOMPILE_TIMEOUT_MS = 15_000;
/** Chunks this close to the focus missing = catch up. */
const URGENT_RADIUS_M = 200;
/** A waypoint counts as reached within this distance (m). */
const WAYPOINT_REACHED_M = 30;
/** The parked car is put to sleep when the fly camera is further away than this (its ground may unload). */
const PARK_DISTANCE_M = 350;
/** Most the player's feet and car body may differ in height for F to get in (m). */
const CAR_REACH_HEIGHT_M = 3;
/** Free roam: no giver has work. */
const NO_GIVERS: ReadonlySet<string> = new Set<string>();
/** Cars left behind after a carjack: at most this many, removed beyond `ABANDONED_DISTANCE_M`. */
const MAX_ABANDONED = 2;
const ABANDONED_DISTANCE_M = 400;
/** Can't jump out above this speed (m/s). */
const MAX_EXIT_SPEED = 9;
/** Sideways offset (m) of the driver's seat from the car body's centre, towards the driver's door. */
const SEAT_SIDE_OFFSET = 0.4;
/** How far (m) below the car body's centre the seated player's feet rest (the cabin floor). */
const SEAT_FLOOR_DROP = 0.55;
/** Respawn this far from where the player was knocked out (m). */
const RESPAWN_OFFSET_M = 140;

/** What traffic and pedestrians react to: position, velocity and the footprint of the player (or their car). */
interface PlayerPresence {
  readonly x: number;
  readonly z: number;
  readonly vx: number;
  readonly vz: number;
  /** Heading: forward is (-sin yaw, -cos yaw). */
  readonly yaw: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

/** Faster than this (m/s) between two steps on foot is a teleport, not a sprint. */
const MAX_PERSON_SPEED = 15;

/** Half-size of a person's footprint (m). */
const FOOT_HALF = 0.35;

const NO_FOOT: FootIntent = { forward: 0, right: 0, sprint: false, jump: false };
const NO_BUTTONS: FootButtons = {
  fire: false,
  aim: false,
  jump: false,
  reload: false,
  slot: 0,
  cycle: 0,
  toggleView: false,
  holster: false,
  crouch: false,
};
const NO_DRIVE: DriveIntent = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  horn: false,
  toggleMode: false,
  interact: false,
  reset: false,
  cameraNext: false,
  lookBehind: false,
};
/** Knocked out at the wheel: foot off the gas, full brakes, never into reverse. */
const KNOCKED_OUT_DRIVE: DriveIntent & { park: true } = { ...NO_DRIVE, park: true };
/** Stopping to get out: firm brakes, nothing else. */
const EXIT_BRAKE_DRIVE: DriveIntent = { ...NO_DRIVE, brake: CAR_EXIT.brakePedal };
/** In reverse the brake pedal drives, so the throttle is what stops a reversing car. */
const EXIT_BRAKE_REVERSING: DriveIntent = { ...NO_DRIVE, throttle: CAR_EXIT.brakePedal };
const EMPTY_ACCOUNT = { online: false, email: null, name: null, picture: null, characterName: '' } as const;
/** An empty car: brakes on, never creeping off in reverse. */
const PARKED = { throttle: 0, brake: 0, steer: 0, handbrake: false, park: true } as const;

/** Composition root (handoff §5): city streaming, physics, the player car, cameras, audio, HUD sync. */
export class Game {
  private readonly scene = new Scene();
  private readonly camera: PerspectiveCamera;
  private readonly fly: FlyCamera;
  private readonly chase: ChaseCamera;
  private readonly flyInput: FreeFlyInput;
  private readonly footInput: FootInput;
  private readonly orbit: OrbitCamera;
  private readonly driveInput = new DriveInput();
  private readonly foot: OnFootPlayer;
  private readonly combat: Combat;
  readonly progress = new PlayerProgress(NEW_PROGRESS);
  /** Open-world feature layer: stats, milestones, collectibles (ADR-036). */
  readonly features = new FeatureHub(this.progress);
  private readonly walkPoint: WalkPoint = { x: 0, y: 0, z: 0, found: false };
  /** Touch screen (coarse pointer): slower aim look and the soft aim assist. */
  private readonly coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  private readonly assistTargets: Array<{ x: number; y: number; z: number }> = [];
  private readonly policeSpots: Array<{ x: number; z: number }> = [];
  private readonly assist: AimAssistResult = { dYaw: 0, dPitch: 0, lookScale: 1, target: -1 };
  private readonly featureNeeds = {
    health: 0,
    maxHealth: PLAYER_BALANCE.maxHealth,
    armor: 0,
    maxArmor: PLAYER_BALANCE.maxArmor,
  };
  /** Photo mode: orbit camera over a frozen simulation (ADR-036). */
  private readonly photo: PhotoSession;
  private readonly photoRayFrom = new Vector3();
  private readonly photoRayDir = new Vector3();
  private photoLook: PhotoLookId = 'none';
  /** Clock hour when photo mode opened (the time scrub is undone on exit). */
  private photoHour = 0;
  /** Photo time scrub: when the sky was last re-baked and the pending trailing bake (0 = none). */
  private photoBakeAt = 0;
  private photoBakeTimer = 0;
  /** Last time-of-day grade, so a photo look can be applied without stepping the clock. */
  private baseGrade: Grade | null = null;
  private readonly featureWorld: FeatureWorld = {
    mode: 'drive',
    x: 0,
    y: 0,
    z: 0,
    carSpeed: 0,
    heat: 0,
    escapes: 0,
    knockedOut: false,
    travelling: false,
    missionActive: false,
    indoors: false,
    hour: 12,
    speed: 0,
    yaw: 0,
  };
  private readonly interiors: Interiors;
  private readonly givers: Givers;
  private readonly missionProps: MissionProps;
  /** The city events calendar (Friday picnics, evening promenade, Newroz): props and the crowd boost. */
  private readonly cityEvents: CityEvents;
  private readonly missions = new MissionRunner(MISSIONS, (id) => this.progress.hasCompleted(id));
  /** Seconds before a door can be used again (you arrive standing in the other door's reach). */
  private doorCooldown = 0;
  private toastId = 0;
  private noticeId = 0;
  /** Reused by the feature host's `heat()` (read every step: no allocation). */
  private readonly heatView: {
    level: number;
    searching: boolean;
    escapeProgress: number;
    circle: { x: number; z: number; radius: number };
    area: { x: number; z: number; radius: number } | null;
  } = { level: 0, searching: false, escapeProgress: 0, circle: { x: 0, z: 0, radius: 0 }, area: null };
  /** The `features`-namespace label of the module prompt `promptNow` last chose. */
  private promptKey: string | null = null;
  /** Protected landmark circles and the same grown by the quiet margin (features' `zones` / `quietAt`). */
  private readonly protectedZones: readonly LandmarkZone[];
  private readonly quietZoneCircles: readonly NoWeaponZone[];
  private readonly featureCamera: CameraPose = { x: 0, y: 0, z: 0, targetX: 0, targetY: 0, targetZ: 0, fovDeg: 55 };
  private cardId = 0;
  /** The chapter whose title card is already up (shown while its auto-start was pending). */
  private cardShownFor: string | null = null;
  /** A story chapter that starts by itself after `t` seconds (chapter 1 after the creator, phone calls). */
  /** Chapter waiting to start by itself; `at` is wall-clock ms (it paces the title card, not the simulation). */
  private pendingAutoStart: { id: string; at: number } | null = null;
  /** The phone-call verdict of the line on screen, kept until the line changes. */
  private callVerdict: { key: string; remote: boolean } | null = null;
  /** Knocked out last step (a knock-out during a mission fails it once). */
  private wasKnockedOut = false;
  /** Hardest crash since the last drawn frame (0..1), played once by the car audio. */
  private pendingImpact = 0;
  /** Hardest metal hit since the last drawn frame (0..1) and where it touched, played once as sparks and a scrape. */
  private pendingSparks = 0;
  private readonly sparkAt = { x: 0, y: 0, z: 0 };
  private sparks: Sparks | null = null;
  /** `foot.landings` already answered with landing dust. */
  private landingsSeen = 0;
  /** A mission conversation was on screen last step. */
  private wasTalking = false;
  /** Character creator: camera faces the player, no movement or weapons. */
  private creator = false;
  private account: AccountBackend | null = null;
  /** Front door (ADR-032): title flyover, studio camera, intro; off for Playwright probes unless `?front`. */
  private frontDoor = true;
  private readonly director = new FrontDoorDirector();
  private readonly directorEvents: DirectorEvent[] = [];
  private readonly uiSfx: UiSfx;
  private character: Character | null = null;
  private savedAt: number | null = null;
  /** The studio has turned the character to face the camera spot. */
  private studioPosed = false;
  /** The chapter the intro leads into. */
  private introMission: Mission | null = null;
  private readonly livePoseTmp = { position: new Vector3(), target: new Vector3() };
  private savedVersion = -1;
  /** The save request in flight (autosaves never overlap, so an older one can't land after a newer one). */
  private saving: Promise<void> | null = null;
  private saveQueued = false;
  /** The character changed (creator, tailor, barber) and the backend doesn't have it yet. */
  private characterDirty = false;
  /** Walker the punch probe keeps following (-1 = none). */
  private probePed = -1;
  /** Latest movement from look/move input (sampled per frame, used by the fixed step). */
  private footMove: FootIntent = NO_FOOT;
  private buttons: FootButtons = NO_BUTTONS;
  /** Ground mode to return to from free-fly. */
  private groundMode: 'foot' | 'drive' = 'drive';
  private readonly abandoned: PlayerCar[] = [];
  private pendingFoot: { x: number; z: number } | null = null;
  /** Continue on foot: land on the walkway point nearest the saved spot (not a walk end), facing the saved way. */
  private pendingFootExact: { x: number; z: number; yaw: number; pitch?: number | undefined } | null = null;
  /** After a mission (re)start travel: turn the player toward the step's target once put down on foot. */
  private faceObjective = false;
  private readonly aimDir = new Vector3(0, 0, -1);
  /** Quality chosen in settings ('auto' = governor) — a URL `?tier=` still wins. */
  private qualityLocked = false;
  /** A fixed resolution from settings: dynamic resolution (and its tier step-down) stays off. */
  private resolutionLocked = false;
  private tierOverrides: TierOverrides = { drawDistance: 'normal', shadows: 'auto' };
  private crowdShare = 1;
  /** The "graphics lowered" notice shows once per session, not on every step. */
  private tierDropNoticed = false;
  private firstPerson = false;
  /** Camera auto-centre setting and seconds since the last on-foot look input while walking forward. */
  private autoCentre = false;
  private lookIdle = 0;
  private creatorTurn = 0;
  private readonly eye = new Vector3();
  private readonly loop: Loop;
  private readonly frameStats = new FrameStats(1);
  private readonly colliders: BuildingColliders;
  private lastMapState: MissionMapState = {
    missionTarget: null,
    giverBlips: [],
    objective: null,
    retry: null,
    flyBlock: null,
    missionActive: false,
    storyMission: false,
  };
  /** Street dressing (medians, railings, compound walls); attached right after construction. */
  dressing: StreetDressing | null = null;
  /** Junction surfaces, crosswalks and stop lines drawn over the baked road ribbons; attached right after construction. */
  junctions: Junctions | null = null;
  private readonly life: CityLife;
  private readonly lifeRoot = new Group();
  private readonly audio = new GameAudio();
  private tier: QualityTier;
  private mode: GameMode;
  private car: PlayerCar | null = null;
  private pendingSpawn: { x: number; z: number } | null = null;
  private lastIntent: DriveIntent = NO_DRIVE;
  /** F / E was pressed at speed: the car brakes until the player can step out. */
  private exitPending = false;
  private lastPublish = 0;
  private governor = new ResolutionGovernor();
  /** A phone whose player chose full graphics (settings.phoneGraphics). */
  private sharpPhone = false;
  /** Which governor options are in use (sharp phone | 30 FPS cap). */
  private governing = 'false|false';
  /** Last animation-frame time the controller was polled at (ms), or -1. */
  private padAt = -1;
  private readonly gamepad = new GamepadInput();
  /** The open weapon wheel: which device holds it, the pointed segment and the mouse's accumulated direction. */
  private wheel: { source: 'mouse' | 'pad' | 'touch'; selected: number; at: { x: number; y: number } } | null = null;
  /** Some device held the wheel button last frame (the wheel opens on a fresh press only). */
  private wheelWasHeld = false;
  /** Weapon chosen on the wheel, handed to combat on the next step. */
  private wheelPick: WeaponId | null = null;
  private readonly touchDevice = matchMedia('(pointer: coarse)').matches;
  /** Script time of the previous frame outside the draw call, and the draw call's own time (s). */
  private cpuSeconds = 0;
  private drawSeconds = 0;
  private paused = false;
  /** The GPU context is gone: nothing restarts the loop until the page reloads. */
  private contextLost = false;
  /** Stopped by the `freezeFrame` probe (or `goToSpot(id, true)`). */
  private frozen = false;
  private freezeOnSpot = false;
  /** Frames in which `renderer.render` actually ran (probes wait on it so screenshots never show a stale view). */
  private drawnFrames = 0;
  /** After `goToSpot`: no drawing until the ring around the new spot is in. */
  private spotHold = false;
  private precompileStarted = false;
  /** Behind the loading screen once the start ring is in: covered frames that start the programs the view needs. */
  private warmUp: { readonly t0: number; playerModel: boolean } | null = null;
  private readonly builds: ProgramBuilds;
  /** The surface textures have loaded or failed (or this tier has none): play starts with the look it keeps. */
  private surfacesSettled = true;
  private readonly viewDir = new Vector3();
  private playerModelReady: Promise<void> = Promise.resolve();
  /** The player's own model, kept so the crowd gets it too once the rest of the cast is in. */
  private playerModels: RealisticModel[] = [];
  private castAdded = false;
  private castSplit: ReturnType<typeof splitCast> = { player: [], rest: [] };
  /** The car's body is disabled (fast travel, or parked far from the fly camera). */
  private carParked = false;
  private travel: { x: number; z: number; t0: number; settled: number } | null = null;
  private readonly tmpDir = new Vector3();
  private readonly tmpViewProj = new Matrix4();
  private readonly landmarkView = new Frustum();
  private readonly projectTmp = new Vector3();
  /** Seconds left of the greeting wave (a raised hand, `FeatureHost.wave`). */
  private waveLeft = 0;
  /** The on-foot player as walkers see them (reused each step), and where they stood last step. */
  private readonly lifePerson: PersonThreat = { x: 0, z: 0, vx: 0, vz: 0, armed: false };
  private lifePersonX = 0;
  private lifePersonZ = 0;
  private lifePersonValid = false;
  private readonly balls: Array<{ body: RAPIER.RigidBody; mesh: Mesh }> = [];
  private readonly ballMaterial = new MeshStandardMaterial({ color: 0xc0392b, roughness: 0.4 });
  private readonly ballGeometry = new SphereGeometry(1.5, 20, 14);
  private readonly focus = new Vector3();
  private sun = new DirectionalLight(LIGHTING.sun.color, LIGHTING.sun.intensity);
  /** Cascaded sun shadows of the current tier, and the split list they were built for ('' = none). */
  private csm: CSMShadowNode | null = null;
  private cascadeKey = '';
  private readonly hemi = new HemisphereLight(LIGHTING.hemi.sky, LIGHTING.hemi.ground, LIGHTING.hemi.intensity);
  /** Day and night cycle (ADR-034): clock, sun/moon, sky, exposure, grade and the night uniforms. */
  readonly timeOfDay = new TimeOfDayRig();
  /** What the day/night cycle writes to each frame (built once, so the frame loop allocates nothing). */
  private timeTargets: TimeOfDayTargets;
  /** Re-bakes the sky's image-based light into one reused target. */
  private readonly skyBaker: SkyEnvironmentBaker;
  private readonly bakeSky = (): Texture | null => this.skyBaker.bake();
  /** Steps since start, for redrawing the shadow map every Nth frame (LIGHTING.shadow[tier].refreshEvery). */
  private shadowFrame = 0;
  /** Half-width of the sun shadow box now (m): larger while flying high. */
  private shadowHalf: number = LIGHTING.shadow.halfExtent;
  private readonly clouds: CloudDome;
  private readonly haze = new HazeFog();
  private weather: WeatherState;
  private readonly rain: Rain;
  private readonly lightX = new Vector3();
  private readonly lightY = new Vector3();
  private readonly postfx: PostFX;

  private constructor(
    private readonly opts: GameOptions,
    private readonly renderer: WebGPURenderer,
    readonly backend: Backend,
    private readonly physics: Physics,
    private readonly city: City,
    colliders: BuildingColliders,
    tier: TierId,
  ) {
    this.tier = TIERS[tier];
    this.mode = opts.startMode;
    this.colliders = colliders;
    this.camera = new PerspectiveCamera(62, 1, 0.3, this.tier.viewDistance);
    this.fly = new FlyCamera(this.camera);
    this.chase = new ChaseCamera(this.camera);
    this.photo = new PhotoSession({
      camera: this.camera,
      canvas: opts.canvas,
      focusPoint: (out) => this.photoFocus(out),
      // Terrain only: roofs, cars and trees under the orbit must not lift the camera floor.
      ground: (x, z) => this.physics.terrainHeight(x, z),
      rayCast: (from, dir, max) =>
        this.cameraRay(
          this.photoRayFrom.set(from.x, from.y, from.z),
          this.photoRayDir.set(dir.x, dir.y, dir.z),
          max,
          this.mode === 'drive' && this.car ? this.car.vehicle.body : this.foot.character.body,
        ),
      draw: () => this.drawScene(),
    });
    this.flyInput = new FreeFlyInput(opts.canvas);
    this.footInput = new FootInput(opts.canvas);
    this.orbit = new OrbitCamera(this.camera, ORBIT_TUNING);

    this.postfx = new PostFX(renderer, this.scene, this.camera, POSTFX);
    this.builds = buildProgramsInParallel(renderer);
    this.skyBaker = new SkyEnvironmentBaker(renderer);
    this.timeTargets = {
      sun: this.sun,
      hemi: this.hemi,
      renderer,
      grade: (g) => {
        this.baseGrade = g;
        this.postfx.setGrade(this.photoLook === 'none' ? g : lookGrade(g, PHOTO_MODE.looks[this.photoLook]));
      },
    };
    renderer.toneMapping = TONE_MAPPING[LIGHTING.toneMapping];
    renderer.toneMappingExposure = LIGHTING.exposure;
    this.scene.backgroundNode = createSkyNode();
    this.clouds = new CloudDome(tier);
    this.weather = initialWeather(opts.weather ?? null);
    this.rain = new Rain(this.scene, WEATHER.drops);
    this.scene.add(this.clouds.mesh);
    this.scene.fog = new FogExp2(HAZE_COLOR, LIGHTING.hazeDensity[tier]);
    this.scene.fogNode = this.haze.node;
    this.scene.add(this.hemi);
    if (opts.fixedHour !== undefined && opts.fixedHour !== null) {
      this.timeOfDay.setHour(opts.fixedHour);
      this.timeOfDay.clock.frozen = true;
    }
    this.stepTimeOfDay(0);
    this.sun.position.copy(SUN_DIR).multiplyScalar(SUN_DISTANCE);
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 900;
    this.setShadowExtent(LIGHTING.shadow.halfExtent);
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(city.root);
    this.lifeRoot.name = 'life';
    this.scene.add(this.lifeRoot);
    this.life = new CityLife(this.lifeRoot, city.nav, physics);
    this.life.peds.spots = liveCrowdSpots;
    this.life.onHonk = (x, z) =>
      this.audio.npcHonk(x, z, this.camera.position.x, this.camera.position.z, this.chaseYaw());
    this.foot = new OnFootPlayer(physics, this.lifeRoot);
    this.combat = new Combat(
      physics,
      this.life,
      this.audio,
      city.nav,
      city.projection,
      this.lifeRoot,
      this.life.humanMaterial,
      this.progress,
    );
    this.combat.onRecover = () => this.respawn();
    this.interiors = new Interiors(
      this.lifeRoot,
      physics,
      city.projection,
      (x, z) => physics.staticGroundHeight(x, z),
      INTERIORS,
      this.life.humanMaterial,
    );
    this.givers = new Givers(this.lifeRoot, this.life.humanMaterial, (t) => this.resolveTarget(t));
    this.missionProps = new MissionProps(this.lifeRoot, (t) => this.resolveTarget(t), tier);
    this.protectedZones = landmarkZones(LANDMARKS, (lat, lon) => city.projection.toLocal(lat, lon));
    this.quietZoneCircles = quietZones(this.protectedZones, STREET_EVENT_TUNING.quietMargin).map((q) => ({
      x: q.x,
      z: q.z,
      r: q.radius,
    }));
    this.cityEvents = new CityEvents(
      this.lifeRoot,
      this.life.humanMaterial,
      (lat, lon) => city.projection.toLocal(lat, lon),
      (x, z) => physics.groundHeight(x, z) ?? city.coarseHeight(x, z),
      this.quietZoneCircles,
      tier,
    );
    this.audio.areaProbe = (x, z) => {
      const inZone = (flag: ZoneFlag): boolean =>
        this.protectedZones.some((q) => q.flags.includes(flag) && Math.hypot(x - q.x, z - q.z) < q.r);
      const road = city.nav.nearestEdge(x, z);
      return {
        sacred: inZone('sacred') || inZone('memorial'),
        bazaar: inZone('vendorHub'),
        park: city.isGrass(x, z),
        roadDistance: road?.distance ?? Infinity,
        roadLanes: road?.edge.lanes ?? 0,
        fountainDistance: city.landmarks.fountainDistance(x, z),
      };
    };
    this.audio.occluded = (x, z) => {
      const from = this.camera.position;
      const dx = x - from.x;
      const dz = z - from.z;
      const dist = Math.hypot(dx, dz);
      // The source's own car body sits at the far end of the ray: stop short of it.
      const exclude = this.mode === 'drive' ? this.car?.vehicle.body : undefined;
      return this.physics.castRay(from, { x: dx / dist, y: 0, z: dz / dist }, dist - 3, exclude) !== null;
    };
    this.features.bind({
      root: this.lifeRoot,
      humanMaterial: this.life.humanMaterial,
      toWorld: (lat, lon) => city.projection.toLocal(lat, lon),
      toGeo: (x, z) => city.projection.toGeo(x, z),
      pavement: (x, z, radius) => {
        const p = nearestOnWalks(city.nav.walkList(), x, z, radius, this.walkPoint);
        return p.found ? { x: p.x, y: p.y, z: p.z } : null;
      },
      settled: (x, z) => this.nearSettled(x, z, PICKUP_SETTLE_RADIUS),
      inCity: (x, z) => {
        const b = city.manifest.bounds;
        return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
      },
      needs: () => {
        const n = this.featureNeeds;
        n.health = this.combat.health;
        n.armor = this.combat.armor;
        return n;
      },
      heal: (n) => this.combat.heal(n),
      addArmor: (n) => this.combat.addArmor(n),
      addCash: (n) => this.progress.addCash(n),
      cash: () => this.progress.cash,
      spend: (n) => this.progress.spend(n),
      addXp: (n) => {
        const level = this.progress.addXp(n) ?? 0;
        if (level > 0) this.toast('level', '', 0, n, level);
      },
      level: () => this.progress.level,
      hour: () => this.timeOfDay.hour,
      setHour: (h) => this.setTime(h, false),
      heat: () => {
        const h = this.combat.heat;
        const v = this.heatView;
        v.level = h.level;
        v.searching = h.searching;
        v.escapeProgress = h.escapeProgress;
        const a = h.searchArea;
        if (a) {
          v.circle.x = a.x;
          v.circle.z = a.z;
          v.circle.radius = a.radius;
        }
        v.area = a ? v.circle : null;
        return v;
      },
      clearHeatIfUnseen: () => {
        if (!this.combat.heat.searching) return false;
        this.combat.settleHeat();
        return true;
      },
      player: () => ({ mode: this.mode, ...this.playerPosition(), yaw: livePose.heading, speed: livePose.speed }),
      car: () => this.car,
      weapons: () => this.combat.arsenal,
      sound: (kind) => this.audio.feature(kind),
      saveNow: () => void this.saveProgress(false),
      zones: () => this.protectedZones,
      interiorSpotNear: (x, y, z, radius) => {
        const hit = this.interiors.spotNear(x, y, z, radius);
        return hit ? { kind: hit.def.kind, spot: hit.spot, nameKey: hit.def.nameKey } : null;
      },
      openInteriorDoors: (out) => this.interiors.openDoors(out),
      quietAt: (x, z) => insideZone(this.quietZoneCircles, x, z),
      ground: (x, z) => city.stepGround(x, z),
      dust: (x, y, z, size) => {
        if (this.tier.id !== 'low') this.combat.fx.impact({ x, y, z }, size);
      },
      setWaypoint: (p) => gameCommands.setWaypoint(p),
      waypoint: () => gameStore.getState().waypoint,
      fastTravel: (p, labelKey) => this.fastTravel(p, labelKey),
      openPanel: (id) => this.setFeaturePanel(id),
      closePanel: () => this.setFeaturePanel(null),
      notify: (key, params = {}) => {
        this.noticeId++;
        featureStore.setState({ notice: { id: this.noticeId, key, params } });
      },
      peopleNear: (x, z, radius, out) => this.life.peds.peopleNear(x, z, radius, out),
      greetPerson: (uid, seconds) => this.life.peds.greet(uid, seconds),
      personAt: (uid, out) => this.life.peds.personAt(uid, out),
      wave: (seconds) => {
        // Waving swaps the arm pose and hides the weapon; with one out, the greeting is spoken only.
        if (this.combat.arsenal.current.id === 'fists') this.waveLeft = seconds;
        tipEvents.greets++;
      },
      project: (x, y, z, out) => {
        const v = this.projectTmp.set(x, y, z).project(this.camera);
        if (v.z < -1 || v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return false;
        out.x = (v.x + 1) / 2;
        out.y = (1 - v.y) / 2;
        return true;
      },
    });
    featureCommands.usePlace = () => this.featureAction('usePlace');
    // G07: the world waits behind the turn-your-phone card (no clock, traffic or police).
    screenHold.subscribe(() => this.syncPause());
    featureCommands.closePanel = () => this.setFeaturePanel(null);
    window.addEventListener('keydown', (e) => {
      const a = actionForKey(e);
      if (a) this.featureAction(a);
    });
    gameCommands.advanceDialogue = () => this.handleMissionEvents(this.missions.advanceDialogue());
    gameCommands.retryMission = () => this.retryMission();
    gameCommands.abandonMission = () => this.abandonMission();
    gameCommands.skipMission = () => this.skipMission();
    gameCommands.previewCharacter = (c) => this.foot.setLook(c);
    gameCommands.finishCreator = (c) => void this.finishCreator(c);
    this.uiSfx = new UiSfx(this.audio.manager);
    this.registerFrontDoorCommands();
    const b = city.manifest.bounds;
    physics.addBounds(b.minX, b.minZ, b.maxX, b.maxZ);

    this.loop = new Loop(
      { step: (dt) => this.step(dt), render: (alpha, dt, realDt) => this.render(alpha, dt, realDt) },
      60,
      new TimeScale(WEAPON_WHEEL.easeSeconds),
    );
    this.gamepad.wheelHoldSeconds = WEAPON_WHEEL.padHoldSeconds;
    this.applyTier(tier);
    const start = this.startPoint();
    if (this.mode === 'drive') this.requestCarAt(start.x, start.z);
    else if (this.mode === 'foot') {
      // Start on foot with the car parked on the nearest road. Until the body is placed, streaming follows the free
      // camera: it must wait over the start, or the ring loads round the origin and the start never gets ground.
      this.holdViewOver(start.x, start.z);
      this.pendingFoot = { ...start };
      this.pendingSpawn = { ...start };
    } else this.goToSpot(DEFAULT_SPOT);
    if (this.mode !== 'fly') this.groundMode = this.mode;
    window.addEventListener('resize', () => this.resize());
    // Phones drop the GPU context under memory pressure: save, stop, and offer a reload (reload once it's back).
    opts.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      // Nothing can draw until the reload: stop the frame loop for good and silence the audio.
      this.contextLost = true;
      this.loop.stop();
      this.renderer.setAnimationLoop(null);
      this.audio.manager.dispose();
      void this.saveProgress(true);
      gameStore.setState({ phase: 'error', errorKey: 'error.contextLost' });
    });
    opts.canvas.addEventListener('webglcontextrestored', () => location.reload());
    document.addEventListener('visibilitychange', () => {
      // Coming back from another app must not drop the player straight into traffic: open the pause menu first.
      if (
        document.hidden &&
        !this.creator &&
        !this.driveInput.menuOpen() &&
        gameStore.getState().session === 'playing'
      ) {
        this.setSettingsOpen(true);
      }
      if (document.hidden) this.loop.stop();
      else if (!this.paused && !this.contextLost) this.loop.start();
    });
    this.resize();
    gameStore.setState({
      mode: this.mode,
      // A manifest cached from before the map existed has no `map` entry; the file name is fixed by the pipeline.
      mapUrl: `${opts.cityUrl}/${city.manifest.map ?? 'map.binz'}`,
      bounds: { ...city.manifest.bounds },
      origin: { lat: city.manifest.origin.lat, lon: city.manifest.origin.lon },
    });
    this.driveInput.menuOpen = () => {
      const g = gameStore.getState();
      const f = featureStore.getState();
      return (
        g.session !== 'playing' ||
        g.settingsOpen ||
        g.mapOpen ||
        f.phoneOpen ||
        f.dominoesOpen ||
        f.followAdOpen ||
        f.photoMode ||
        f.shopOpen !== null ||
        f.panel !== null ||
        workshopView.getState().open
      );
    };
    gameCommands.toggleMute = () => this.updateSettings({ muted: !gameStore.getState().settings.muted });
    gameCommands.setMapOpen = (open) => this.setMapOpen(open);
    gameCommands.setSettingsOpen = (open) => this.setSettingsOpen(open);
    // Escape while the mouse is captured only releases it (the browser keeps the key): pause like Escape would.
    // Deferred, so a browser that also delivers that Escape doesn't toggle the menu straight back.
    this.footInput.onPointerLost = () => {
      // Escape with the wheel open means "never mind": close it, don't pause.
      if (this.wheel) {
        this.closeWheel(false, false);
        return;
      }
      // A dialog that freed the mouse itself (the workshop) owns that Escape: no pause menu behind it.
      if (this.driveInput.menuOpen()) return;
      setTimeout(() => {
        // A tab switch or window blur frees the mouse too: that only pauses, it must not end a time trial.
        const away = document.hidden || !document.hasFocus();
        // A time trial's Escape ends the run instead of pausing (the race slot's own Escape never sees this one).
        if (!away && raceHud.getState().phase !== 'idle') {
          raceCommands.stop();
          return;
        }
        if (!this.creator && gameStore.getState().session === 'playing') this.setSettingsOpen(true);
      }, 120);
    };
    gameCommands.pickWeapon = (id) => {
      if (!this.wheel) return;
      this.wheel.selected = WHEEL_WEAPONS.indexOf(id);
      this.closeWheel(true, false);
    };
    gameCommands.updateSettings = (patch) => this.updateSettings(patch);
    this.applySettings(gameStore.getState().settings);
    gameCommands.setWaypoint = (p) => gameStore.setState({ waypoint: p });
    gameCommands.fastTravel = (p, label, footHeading, footPitch) =>
      this.requestFastTravel(p, label, footHeading, footPitch);
  }

  static async create(opts: GameOptions): Promise<Game> {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const hints = {
      isTouch: matchMedia('(pointer: coarse)').matches,
      deviceMemoryGB: nav.deviceMemory ?? null,
      hardwareConcurrency: navigator.hardwareConcurrency || 4,
      isWebGPU: !opts.forceWebGL && 'gpu' in navigator,
      gpu: readGpuRenderer(),
      screenPixels: screen.width * screen.height * (window.devicePixelRatio || 1) ** 2,
    };
    const tier = opts.forcedTier ?? initialTier(hints);
    // The physics WASM (3 MB) compiles and the city manifest, far terrain and prop library download while the renderer
    // starts up: none of them needs another (a slow link used to fetch the manifest only after the wasm). The Blender
    // faces and bodies load alongside, before any character is built.
    const physicsLoad = Physics.create();
    const blenderParts = Promise.all([loadBlenderHeads(), loadBlenderBodies(OUTFIT_IDS)]);
    let colliders: BuildingColliders | null = null;
    let dressing: StreetDressing | null = null;
    let junctions: Junctions | null = null;
    const lamps = new StreetLamps(tier);
    const cityLoad = City.load(opts.cityUrl, physicsLoad, {
      onChunkReady: (key, group, poles) => {
        colliders?.chunkReady(key, group);
        dressing?.chunkReady(key, group, poles);
        junctions?.chunkReady(key, group);
        lamps.chunkReady(key, group);
      },
      onChunkRemoved: (key) => {
        colliders?.chunkRemoved(key);
        dressing?.chunkRemoved(key);
        junctions?.chunkRemoved(key);
        lamps.chunkRemoved(key);
      },
    });
    const [{ renderer, backend }, physics, city] = await Promise.all([
      createRenderer(opts.canvas, { forceWebGL: opts.forceWebGL }),
      physicsLoad,
      cityLoad,
      blenderParts,
    ]);
    gameStore.setState({ phase: 'loading', backend, tier });
    colliders = new BuildingColliders(physics, city.manifest.chunkSize, (x, z) => city.terrainHeight(x, z));
    dressing = new StreetDressing(
      physics,
      city.nav,
      city.manifest.chunkSize,
      city.buildingMaterial,
      landmarkZones(LANDMARKS, (lat, lon) => city.projection.toLocal(lat, lon)),
      () => city.landmarks.propClearings,
      city.landmarks.dressingKeepOuts,
    );
    // The tailor's and barber's own trade signs over their shopfronts (shop kinds are trade ids).
    dressing.forcedSigns = SHOP_SPOTS.map((s) => ({ ...city.projection.toLocal(s.lat, s.lon), trade: s.kind }));
    dressing.onPlannedColliders = (key, boxes) => city.setPlannedProps(key, boxes);
    city.root.add(dressing.root);
    junctions = new Junctions(
      city.nav,
      city.manifest.chunkSize,
      (x, z) => city.terrainHeight(x, z),
      city.roadMaterial,
      city.junctionMarkMaterial,
    );
    city.root.add(junctions.root);
    gameStore.setState({ chunksTotal: city.manifest.chunks.length, attribution: city.manifest.attribution });
    const game = new Game(opts, renderer, backend, physics, city, colliders, tier);
    // PBR surface textures (ADR-044) stream in after start; until then, and if they fail, vertex colours stay.
    if (SURFACE_TEXTURES.tiers[tier] !== null) {
      game.surfacesSettled = false;
      loadSurfaceTextures(renderer)
        .then(
          (t) => city.useSurfaceTextures(t),
          (err: unknown) => console.error('surface textures unavailable, keeping vertex colours', err),
        )
        .finally(() => {
          game.surfacesSettled = true;
        });
    }
    game.dressing = dressing;
    game.junctions = junctions;
    game.attachLamps(lamps);
    if (debugEnabled()) game.buildDebugPanel();
    return game;
  }

  start(): void {
    this.loop.start();
    this.renderer.setAnimationLoop((t) => {
      const t0 = performance.now();
      this.drawSeconds = 0;
      this.pollGamepad(t);
      this.loop.frame(t);
      // Script cost of the frame without the draw call (which can also stall on a busy GPU): the governor tells a
      // CPU-bound frame rate from a GPU-bound one with it.
      this.cpuSeconds = Math.max(0, (performance.now() - t0) / 1000 - this.drawSeconds);
    });
  }

  /**
   * The controller is read every display frame, also while paused (the loop is stopped then), so Menu can close the
   * pause menu it opened. Menu / View act like Escape / M: the pause menu and map open and close as from the keyboard.
   */
  private pollGamepad(t: number): void {
    const dt = this.padAt < 0 ? 0 : Math.min(0.1, (t - this.padAt) / 1000);
    this.padAt = t;
    const playing = gameStore.getState().session === 'playing';
    const menu = this.gamepad.poll(dt, playing && !this.paused && !this.photo.active);
    if (menu && playing) {
      const code = menu === 'pause' ? 'Escape' : menu === 'map' ? 'KeyM' : actionKey(menu);
      window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    }
  }

  // ── Public API used by the UI, the debug panel and Playwright probes ─────────────────────────────

  /** Street-lamp glow, light pools and the nearest real lamp lights (built in `create`, before the city streams). */
  private lamps: StreetLamps | null = null;

  private attachLamps(lamps: StreetLamps): void {
    this.lamps = lamps;
    lamps.setTier(this.tier.id);
    lamps.setFog(this.haze.factor);
    this.scene.add(lamps.root);
  }

  /** Sets the clock to `hours` (0–24) and, with `hold` (default), keeps it there (probes, screenshots). */
  setTime(hours: number, hold = true): void {
    this.timeOfDay.setHour(hours);
    this.timeOfDay.clock.frozen = hold || this.timeOfDay.clock.frozen;
    this.timeOfDay.invalidateEnvironment();
    this.stepTimeOfDay(0);
  }

  /** The in-game clock hour, 0–24. */
  get timeHours(): number {
    return this.timeOfDay.hour;
  }

  /**
   * Probe: draws one final frame and stops the frame loop, so a page capture doesn't wait on fresh WebGL frames
   * (on CPU rendering each capture otherwise costs ~10 frames). `unfreeze` resumes.
   */
  freezeFrame(): void {
    if (this.frozen || this.contextLost) return;
    this.frozen = true;
    this.renderer.setAnimationLoop(null);
    this.loop.stop();
    this.drawScene();
  }

  /** True while the frame loop is stopped by `freezeFrame` / `goToSpot(id, true)`. */
  get isFrozen(): boolean {
    return this.frozen;
  }

  unfreeze(): void {
    if (!this.frozen || this.contextLost) return;
    this.frozen = false;
    this.start();
  }

  /** Number of frames actually drawn so far (frames skipped while covered do not count). */
  get framesDrawn(): number {
    return this.drawnFrames;
  }

  /**
   * Teleports the fly camera to a photo spot; nothing is drawn until its ring is in. With `freeze`, the loop stops
   * right after that first frame (a probe photo: no queued frames for the page capture to wait on; `unfreeze` resumes).
   */
  goToSpot(id: string, freeze = false): void {
    const spot = PHOTO_SPOTS.find((s) => s.id === id);
    if (!spot) throw new Error(`unknown photo spot ${id}`);
    const p = this.city.projection.toLocal(spot.lat, spot.lon);
    const ground = this.physics.groundHeight(p.x, p.z) ?? this.city.coarseHeight(p.x, p.z);
    this.setMode('fly');
    this.fly.set(
      p.x,
      ground + spot.heightAboveGround,
      p.z,
      (-spot.heading * Math.PI) / 180,
      (spot.pitch * Math.PI) / 180,
    );
    this.fly.apply(1);
    // Move the streaming focus now, so `chunksSettled()` reads false until the new ring is in (not one frame later).
    this.focus.set(p.x, 0, p.z);
    this.spotHold = true;
    this.freezeOnSpot = freeze;
  }

  setMode(mode: GameMode): void {
    if (mode === this.mode || this.travel) return;
    // Landing puts the player where the camera is: no flying off mid-mission or away from the police.
    const block = mode === 'fly' ? flyBlockFor(this.missions.current !== null, this.combat.heat.level) : null;
    if (block) {
      this.toast('flyBlocked', block === 'mission' ? 'map.travelBlockedMission' : 'map.travelBlockedHeat', 0, 0, 0);
      return;
    }
    // A crash or scrape banked on the last frame in the car must not burst at the next car's first frame.
    if (this.mode === 'drive') {
      this.pendingImpact = 0;
      this.pendingSparks = 0;
    }
    // Flying would carry the player to a delivery drop or fare destination for free: it ends a side job.
    if (mode === 'fly') this.features.endJob('travel');
    // Only on foot is the mouse captured (it turns the camera); driving and flying give it back.
    if (mode !== 'foot') this.footInput.releasePointer();
    if (mode === 'fly') {
      this.fly.set(this.camera.position.x, this.camera.position.y, this.camera.position.z, this.chaseYaw(), -0.15);
    } else if (mode === 'drive' && (!this.car || this.carParked) && !this.pendingSpawn) {
      this.requestCarAt(this.fly.position.x, this.fly.position.z);
    } else if (mode === 'drive') {
      // Back in the same car: its speed from before the flight must not read as a crash (shake, FOV kick).
      this.chase.reset();
    } else if (mode === 'foot' && this.mode === 'fly') {
      // Land where the fly camera is.
      this.pendingFoot = { x: this.fly.position.x, z: this.fly.position.z };
    }
    if (mode !== 'foot') {
      this.foot.setActive(false);
      this.foot.crouched = false;
    }
    if (mode !== 'fly') this.groundMode = mode;
    if ((this.mode === 'foot' && mode === 'drive') || (this.mode === 'drive' && mode === 'foot')) this.audio.door();
    this.mode = mode;
    this.footInput.enabled = mode === 'foot';
    gameStore.setState({ mode, aiming: false });
  }

  /** Gets out of the car on the driver's side (left: Slemani drives on the right). */
  private exitCar(): void {
    const car = this.car;
    if (!car || this.carParked || Math.abs(car.vehicle.state.speed) > MAX_EXIT_SPEED) return;
    const p = car.vehicle.body.translation();
    this.tmpDir.set(0, 0, -1).applyQuaternion(car.renderQuat);
    const yaw = Math.atan2(-this.tmpDir.x, -this.tmpDir.z);
    // Car right = (cos yaw, −sin yaw); try the driver's door, then the passenger side, then behind.
    const sides: Array<[number, number]> = [
      [-Math.cos(yaw) * 1.45, Math.sin(yaw) * 1.45],
      [Math.cos(yaw) * 1.45, -Math.sin(yaw) * 1.45],
      [Math.sin(yaw) * 3.2, Math.cos(yaw) * 3.2],
    ];
    for (const [dx, dz] of sides) {
      const x = p.x + dx;
      const z = p.z + dz;
      // The ground itself, not a car roof; and a side with anything standing on it (a car alongside in a jam) is
      // no way out.
      const ground = this.physics.staticGroundHeight(x, z);
      if (ground === null || ground > p.y + 1.2) continue;
      const top = this.physics.groundHeight(x, z);
      if (top !== null && top > ground + 0.5) continue;
      this.setMode('foot');
      this.foot.setActive(true, x, ground + 0.02, z, yaw);
      // Driving on the right, the driver sits on the car's left: the step-out starts from that seat.
      this.foot.playExit(
        p.x - Math.cos(yaw) * SEAT_SIDE_OFFSET,
        p.y - SEAT_FLOOR_DROP,
        p.z + Math.sin(yaw) * SEAT_SIDE_OFFSET,
        yaw,
      );
      this.orbit.blendIn(yaw);
      return;
    }
  }

  /**
   * F / E on foot: next dialogue line, talk to a job giver, use a door, get into a car, or retry a failed mission —
   * in that order. The retry offer stands for a while wherever the player is, so anything nearer to hand comes first
   * (and turns the offer down).
   */
  private interactOnFoot(): void {
    if (this.missions.dialogue) {
      this.handleMissionEvents(this.missions.advanceDialogue());
      return;
    }
    const f = this.foot.position;
    const giver = this.givers.near(f.x, f.y, f.z, MISSION_REACH.talk);
    const job = giver && this.storyOn ? this.missions.offer(giver.id, this.progress.level) : null;
    if (job) {
      this.missions.dismissRetry();
      this.handleMissionEvents(this.missions.start(job.id));
      return;
    }
    const door = this.doorCooldown > 0 ? null : this.interiors.doorNear(f.x, f.y, f.z);
    if (door) {
      this.missions.dismissRetry();
      this.useDoor(door);
      return;
    }
    if (this.features.interact(this.featureWorld, true) || this.enterCar()) {
      this.missions.dismissRetry();
      return;
    }
    if (this.features.interact(this.featureWorld, false)) {
      this.missions.dismissRetry();
      return;
    }
    if (this.missions.retryOffer) this.retryMission();
  }

  /** Through a door: a quick fade, and the player is inside the room (or back on the street). */
  private useDoor(hit: DoorHit): void {
    const pose = hit.kind === 'enter' ? this.interiors.enterPose(hit.id) : this.interiors.exitPose(hit.id);
    if (!pose) return;
    this.foot.setActive(true, pose.x, pose.y + 0.05, pose.z, pose.yaw);
    this.orbit.reset(pose.yaw);
    this.doorCooldown = 1;
    gameStore.setState({ blink: gameStore.getState().blink + 1 });
  }

  /** World position of a mission target (null while it isn't streamed in or the room isn't built). */
  private resolveTarget(t: Target): { x: number; y: number; z: number } | null {
    if ('lat' in t) {
      const p = this.city.projection.toLocal(t.lat, t.lon);
      const y = this.physics.groundHeight(p.x, p.z) ?? this.city.coarseHeight(p.x, p.z);
      return { x: p.x, y, z: p.z };
    }
    if ('door' in t) return this.interiors.doorPosition(t.door);
    return this.interiors.spot(t.interior, t.spot);
  }

  /**
   * Like `resolveTarget`, but never null for a place that isn't streamed in yet: doors and rooms fall back to the
   * street door's map position (map markers, guidance and retries — never mission completion).
   */
  private locateTarget(t: Target): { x: number; y: number; z: number } | null {
    const exact = this.resolveTarget(t);
    if (exact) return exact;
    const id = 'door' in t ? t.door : 'interior' in t ? t.interior : null;
    const def = id ? INTERIORS.find((i) => i.id === id) : undefined;
    return def ? this.latLonPoint(def.door) : null;
  }

  private latLonPoint(at: LatLon): { x: number; y: number; z: number } {
    const p = this.city.projection.toLocal(at.lat, at.lon);
    return { x: p.x, y: this.physics.groundHeight(p.x, p.z) ?? this.city.coarseHeight(p.x, p.z), z: p.z };
  }

  /** Map position of a giver's spot (a room's street door for givers indoors). */
  private giverLatLon(giverId: string): LatLon | null {
    const at = giverById(giverId)?.at;
    if (!at) return null;
    if ('lat' in at) return at;
    const id = 'door' in at ? at.door : at.interior;
    return INTERIORS.find((i) => i.id === id)?.door ?? null;
  }

  /** Pays out, notifies, spawns what the story asks for, and keeps the dialogue/objective on screen in sync. */
  private handleMissionEvents(events: readonly MissionEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'started':
          if (this.pendingAutoStart?.id === e.mission.id) this.pendingAutoStart = null;
          if (e.mission.chapter === undefined) this.toast('started', e.mission.titleKey, 0, 0, 0);
          else if (this.cardShownFor !== e.mission.id) this.showChapterCard(e.mission.chapter, e.mission.titleKey);
          this.cardShownFor = null;
          break;
        case 'failed':
          this.toast(e.reason === 'down' ? 'failedDown' : 'failed', e.mission.titleKey, 0, 0, 0);
          break;
        case 'completed':
          this.completeMission(e.mission, e.cash, e.xp);
          break;
        case 'spawnCrew':
          this.spawnCrew(e.request);
          break;
        case 'clearCrew':
          this.combat.crews.clear();
          break;
        case 'setHeat': {
          const p = this.playerPosition();
          this.combat.heat.raiseTo(e.level, p.x, p.z);
          break;
        }
        case 'spawnCar':
          this.spawnMissionCar(e.target, e.livery);
          break;
        case 'line':
          break;
      }
    }
    this.syncCheckpoint();
    this.publishMission();
  }

  private completeMission(mission: Mission, cash: number, xp: number): void {
    this.progress.addCash(cash);
    const level = this.progress.addXp(xp) ?? 0;
    this.progress.complete(mission.id);
    this.features.onMissionComplete(mission.chapter !== undefined, cash);
    this.toast(mission.chapter !== undefined ? 'chapter' : 'complete', mission.titleKey, cash, xp, level);
    const weapon = mission.reward.weapon;
    if (weapon) {
      // Handed over with full pockets of rounds, in hand.
      this.combat.arsenal.addAmmo(weapon, weaponDef(weapon).maxReserve);
      this.combat.arsenal.select(weapon);
    }
    if (mission.chapter !== undefined) {
      const next = this.missions.nextChapter();
      if (next?.autoStart) this.scheduleAutoStart(next, MISSION_REACH.autoStartDelay);
      else if (!next && this.missions.storyComplete) this.showChapterCard(0, 'story.complete');
    }
    void this.saveProgress(false);
  }

  /** Feet (on foot) or car position of the player. */
  private playerPosition(): { x: number; y: number; z: number } {
    const inCar = this.mode === 'drive' && this.car !== null && !this.carParked;
    if (inCar && this.car) {
      const t = this.car.vehicle.body.translation();
      return { x: t.x, y: t.y - 0.8, z: t.z };
    }
    const f = this.foot.position;
    return { x: f.x, y: f.y, z: f.z };
  }

  /**
   * An `eliminate` step: places the crew on sidewalks (or inside the room) around the target — never in a no-weapon
   * zone, on a roof, or on top of the player — facing the player.
   */
  private spawnCrew(r: CrewRequest): void {
    const f = this.playerPosition();
    const room = 'interior' in r.target ? r.target.interior : null;
    const minD = room ? CREW_BALANCE.minPlayerDistanceRoom : CREW_BALANCE.minPlayerDistance;
    const candidates: Array<{ x: number; z: number }> = [];
    if (!room) {
      for (const w of this.city.nav.walkList()) {
        for (let i = 0; i < w.points.length; i += 3) {
          const x = w.points[i] ?? 0;
          const z = w.points[i + 2] ?? 0;
          if (Math.hypot(x - r.at.x, z - r.at.z) <= r.radius) candidates.push({ x, z });
        }
      }
    }
    const accept = (x: number, z: number): boolean => {
      if (Math.hypot(x - f.x, z - f.z) < minD || this.combat.noWeaponsAt(x, z)) return false;
      if (room) return this.roomFits(room, x, r.at.y, z);
      const g = this.physics.groundHeight(x, z);
      return g !== null && g - this.city.coarseHeight(x, z) < 1.5;
    };
    const points = pickSpawnPoints(
      r.at.x,
      r.at.z,
      r.count,
      r.radius,
      Math.random,
      accept,
      CREW_BALANCE.spacing,
      candidates,
    );
    const ground = points.map((p) => ({
      x: p.x,
      y: room ? r.at.y : (this.physics.groundHeight(p.x, p.z) ?? r.at.y),
      z: p.z,
    }));
    // Placed crews count as seen at once: a whole squad downed within the step it spawned (a shotgun blast) still
    // clears the fight instead of a second crew being asked for.
    if (this.combat.crews.spawn(ground, r.boss, f.x, f.z) > 0) this.missions.crewPlaced();
  }

  /** A crew member standing at (x, z) is well inside `room` (not in or against a wall). */
  private roomFits(room: string, x: number, y: number, z: number): boolean {
    const m = 0.7;
    return [
      [m, m],
      [m, -m],
      [-m, m],
      [-m, -m],
    ].every(([dx, dz]) => this.interiors.inside(x + (dx ?? 0), y + 0.5, z + (dz ?? 0)) === room);
  }

  /** A particular car for a `car` step (Hama's taxi), on the road next to the target. */
  private spawnMissionCar(target: Target, livery: 'taxi'): void {
    // Already at the wheel: the step is done anyway.
    if (this.mode === 'drive') return;
    const p = this.locateTarget(target);
    if (!p) return;
    const pose = this.roadPoseNear(p.x, p.z) ?? { x: p.x, z: p.z, yaw: 0 };
    const ground = this.physics.staticGroundHeight(pose.x, pose.z) ?? p.y;
    if (this.car && !this.carParked) {
      this.abandoned.push(this.car);
      while (this.abandoned.length > MAX_ABANDONED) this.abandoned.shift()?.dispose(this.scene);
    } else if (this.car) {
      this.car.dispose(this.scene);
    }
    const cls = vehicleClass(PLAYER_CLASS);
    const look = cls.liveries.find((l) => l.id === livery);
    this.car = new PlayerCar(this.physics, cls, 0, this.scene, pose.x, ground + 0.85, pose.z, pose.yaw, look);
    this.carParked = false;
  }

  /** Restarts a failed mission from its last checkpoint: the player is put back at the checkpoint (or the giver). */
  retryMission(): void {
    const offer = this.missions.retryOffer;
    if (!offer || this.travel || this.combat.isKnockedOut) return;
    this.putPlayerAtStart(offer.mission, offer.at, offer.inCar);
    this.handleMissionEvents(this.missions.retry());
  }

  /** Clears heat and crews and puts the player at a mission (re)start: the step's spot, or the giver; car if needed. */
  private putPlayerAtStart(mission: Mission, spot: LatLon | null, inCar: boolean): void {
    this.combat.heat.clear();
    this.combat.police.clear();
    this.combat.crews.clear();
    const at = spot ?? this.giverLatLon(mission.giver);
    if (!at) return;
    const p = this.city.projection.toLocal(at.lat, at.lon);
    if (inCar && this.mode === 'foot') this.setMode('drive');
    else if (!inCar && this.mode === 'drive') {
      this.exitCar();
      // Still at the wheel (too fast to get out, no room, or no car yet): the travel puts the player down on foot.
      if (this.mode === 'drive') this.setMode('foot');
    }
    this.faceObjective = true;
    this.fastTravel({ x: p.x, z: p.z }, null);
  }

  /** Gives up the running mission from the pause menu: no reward, no retry; heat stays as it is. */
  abandonMission(): void {
    if (!this.missions.current) return;
    const mission = this.missions.current;
    this.missions.abandon();
    this.combat.crews.clear();
    liveBlips.enemies.length = 0;
    this.pendingAutoStart = null;
    this.progress.setCheckpoint(null);
    this.toast('abandoned', mission.titleKey, 0, 0, 0);
    this.setSettingsOpen(false);
    this.publishMission();
    void this.saveProgress(false);
  }

  /**
   * For players who would rather roam than play the story: the running chapter (or the one waiting for them, "Next:
   * talk to …") counts as done without its reward, and nothing auto-starts after it. The next chapter stays on offer
   * at its giver for whenever they want it.
   */
  skipMission(): void {
    if (gameStore.getState().session !== 'playing') return;
    const active = this.missions.current;
    const mission = active ?? this.missions.nextChapter();
    if (!mission || mission.chapter === undefined) return;
    if (active) {
      this.missions.abandon();
      this.combat.crews.clear();
      liveBlips.enemies.length = 0;
    }
    this.missions.dismissRetry();
    this.pendingAutoStart = null;
    this.progress.setCheckpoint(null);
    this.progress.complete(mission.id);
    this.toast('skipped', mission.titleKey, 0, 0, 0);
    this.setSettingsOpen(false);
    this.publishMission();
    void this.saveProgress(false);
  }

  /**
   * A returning player picks up the unfinished mission where the save left it (the runner has already started it):
   * put at the step's spot or the giver, in a car if the step needs one.
   */
  private resumeMission(savedStep: number, events: readonly MissionEvent[]): void {
    const mission = this.missions.current;
    if (mission) {
      const step = this.missions.checkpoint?.step ?? savedStep;
      const { at, inCar } = startPoint(mission, step);
      this.putPlayerAtStart(mission, at, inCar);
    }
    this.handleMissionEvents(events);
  }

  /** Keeps the saved checkpoint in step with the runner (cheap compare; only a change touches the save). */
  private syncCheckpoint(): void {
    const id = this.missions.checkpointMission;
    const step = this.missions.checkpointStep;
    const saved = this.progress.checkpoint;
    if (id === (saved?.mission ?? null) && (id === null || step === saved?.step)) return;
    this.progress.setCheckpoint(id === null ? null : { mission: id, step });
  }

  /** A chapter that starts by itself in `delay` s; its title card goes up right away, before the dialogue. */
  private scheduleAutoStart(m: Mission, delay: number): void {
    if (!this.storyOn) return;
    this.pendingAutoStart = { id: m.id, at: performance.now() + delay * 1000 };
    if (m.chapter === undefined) return;
    this.showChapterCard(m.chapter, m.titleKey);
    this.cardShownFor = m.id;
  }

  /** Brief "Chapter N · Title" card (chapter 0: the story's end card). */
  private showChapterCard(chapter: number, titleKey: string): void {
    this.cardId++;
    const id = this.cardId;
    gameStore.setState({ chapterCard: { id, chapter, titleKey } });
    // Free play (the follow ad, the tips) waits only while the card is up.
    setTimeout(() => {
      if (gameStore.getState().chapterCard?.id === id) gameStore.setState({ chapterCard: null });
    }, CHAPTER_CARD_MS);
  }

  private toast(kind: Toast['kind'], titleKey: string, cash: number, xp: number, level: number): void {
    this.toastId++;
    gameStore.setState({ toast: { id: this.toastId, kind, titleKey, cash, xp, level } });
  }

  private publishMission(): void {
    this.givers.setStages(this.missions.staging);
    const d = this.missions.dialogue;
    const giver = d && d.speaker !== 'player' ? speakerById(d.speaker) : undefined;
    if (!d) this.callVerdict = null;
    const remote = d ? this.lineIsRemote(d) : false;
    gameStore.setState({
      dialogue: d
        ? {
            speaker: d.speaker,
            nameKey: giver?.nameKey ?? null,
            lineKey: d.lineKey,
            index: d.index,
            total: d.total,
            pitch: giver?.voicePitch ?? 1,
            voice: voiceIdFor(d.speaker, this.character?.outfit ?? null),
            remote,
          }
        : null,
      ...this.missionMapState(),
    });
  }

  /** Decides once per line whether it is a phone call; rings when a call's first line appears. */
  private lineIsRemote(d: { speaker: string; lineKey: string; index: number; inPerson: boolean }): boolean {
    const key = `${d.speaker}|${d.lineKey}|${d.index}`;
    if (this.callVerdict?.key === key) return this.callVerdict.remote;
    const at = this.givers.positionOf(d.speaker);
    const remote =
      !d.inPerson &&
      isPhoneCall(d.speaker, this.missions.companion, at, this.playerPosition(), MISSION_REACH.phoneCallBeyond);
    this.callVerdict = { key, remote };
    if (remote && d.index === 0) this.audio.phoneRing();
    return remote;
  }

  /** Gets into the player's car or takes one from traffic within reach; false when there is none. */
  private enterCar(): boolean {
    const f = this.foot.position;
    const reach = PLAYER_BALANCE.enterDistance + 1.4;
    if (this.ownCarInReach(f, reach)) {
      this.setMode('drive');
      this.chase.blendIn();
      return true;
    }
    const taken = this.life.traffic.takeCarNear(f.x, f.z, reach);
    if (!taken) return false;
    this.carjack(taken);
    return true;
  }

  /** The player's car is out and within `reach` of the feet (level with them too: not below a bridge or a cliff). */
  private ownCarInReach(f: { x: number; y: number; z: number }, reach: number): boolean {
    if (!this.car || this.carParked) return false;
    const c = this.car.vehicle.body.translation();
    return Math.hypot(c.x - f.x, c.z - f.z) < reach && Math.abs(c.y - f.y) < CAR_REACH_HEIGHT_M;
  }

  private carjack(t: TakenCar): void {
    if (this.car && !this.carParked) {
      this.abandoned.push(this.car);
      while (this.abandoned.length > MAX_ABANDONED) this.abandoned.shift()?.dispose(this.scene);
    } else if (this.car) {
      this.car.dispose(this.scene);
    }
    // G25: the player drives what they took (a taxi stays a sedan, the only class with the taxi livery).
    const cls = takenClass(t.model);
    const livery = t.taxi
      ? cls.liveries.find((l) => l.id === 'taxi')
      : {
          id: 'traffic',
          color: [Math.floor(t.body / 65536) / 255, (Math.floor(t.body / 256) % 256) / 255, (t.body % 256) / 255] as [
            number,
            number,
            number,
          ],
        };
    this.car = new PlayerCar(this.physics, cls, 0, this.scene, t.x, t.y + 0.85, t.z, t.yaw, livery);
    // G09: a taken car is someone's daily driver, not new.
    this.car.restoreCondition(takenCondition(Math.random()));
    this.carParked = false;
    // The driver climbs out of the left door and runs from the player.
    const f = this.foot.position;
    this.life.peds.spawnFleeing(t.x - Math.cos(t.yaw) * 1.4, t.z + Math.sin(t.yaw) * 1.4, f.x, f.z);
    // Mosques, shrines and Amna Suraka are no-heat zones (CLAUDE.md §11): no police are sent there.
    if (!this.combat.noWeaponsAt(t.x, t.z)) {
      this.combat.heat.report('carjack', this.life.peds.anyWithin(t.x, t.z, 60), t.x, t.z);
    }
    this.setMode('drive');
    this.chase.blendIn();
  }

  /** Knocked out: the screen goes dark and the player comes round on foot a little way off. */
  private respawn(): void {
    const p = livePose;
    const a = Math.random() * Math.PI * 2;
    if (this.mode !== 'foot') this.setMode('foot');
    this.fastTravel(
      { x: p.x + Math.cos(a) * RESPAWN_OFFSET_M, z: p.z + Math.sin(a) * RESPAWN_OFFSET_M },
      'hud.recovered',
    );
  }

  /** Opens / closes the full-screen map; the simulation pauses while it is open. */
  setMapOpen(open: boolean): void {
    if (open && (this.travel || gameStore.getState().phase !== 'ready')) return;
    if (open) this.footInput.releasePointer();
    gameStore.setState({ mapOpen: open });
    this.syncPause();
  }

  /**
   * Signs the player in: loads saved money / XP / jobs and their character, or opens the character creator for a
   * new player. Progress then saves every few seconds and when the page closes.
   */
  async attachAccount(backend: AccountBackend, opts: { readonly frontDoor: boolean }): Promise<void> {
    this.account = backend;
    this.frontDoor = opts.frontDoor;
    const data = await backend.load();
    this.progress.load(data.progress);
    this.features.sync();
    this.savedVersion = this.progress.version;
    this.character = data.character;
    this.savedAt = data.savedAt;
    if (data.character) this.foot.setLook(data.character);
    gameStore.setState({
      account: {
        online: backend.online,
        email: data.user?.email ?? null,
        name: data.user?.name ?? null,
        picture: data.user?.picture ?? null,
        characterName: data.character?.name ?? '',
      },
      sync: { state: backend.online ? 'saved' : 'local', at: data.savedAt },
    });
    this.publishSave();
    // A returning player goes straight into play where they stopped (the owner: "you go into the game
    // immediately"); the title is for a new player, and for the notice a sign-in redirect brings back.
    if (this.frontDoor && (!data.character || gameStore.getState().notice)) this.showTitle();
    else if (data.character) this.beginPlay(true);
    else this.openStudio();
    // Every 45 s plus page hide and every payout: often enough to lose little, rare enough to stay in free tiers.
    setInterval(() => void this.saveProgress(false), 45_000);
    // keepalive fetch rather than sendBeacon: the Worker's PUT + CSRF header contract stays as it is.
    const hide = (): void => {
      this.features.beforeSave();
      this.account?.stash?.(this.progress.toJSON());
      void this.saveProgress(true);
    };
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) hide();
    });
  }

  // ── Front door (ADR-032) ─────────────────────────────────────────────────────────────────────────

  private registerFrontDoorCommands(): void {
    gameCommands.continueGame = () => this.continueGame();
    gameCommands.newGame = () => this.newGame();
    gameCommands.cancelCreator = () => this.cancelCreator();
    gameCommands.studioView = (v) => {
      if (v.reset) this.director.resetView();
      if (v.turn !== undefined) this.director.addTurn(v.turn);
      if (v.zoom !== undefined) this.director.setZoom(v.zoom);
      gameStore.setState({ studioZoom: this.director.zoomLevel });
    };
    gameCommands.skipIntro = () => this.skipIntro();
    gameCommands.quitToTitle = () => void this.quitToTitle();
    gameCommands.uiSound = (k) => this.uiSfx.play(k);
    featureCommands.enterPhoto = () => this.enterPhoto();
    featureCommands.setPhoneOpen = (open) => this.setPhoneOpen(open);
    featureCommands.setDominoesOpen = (open) => this.setDominoesOpen(open);
    featureCommands.setFollowAdOpen = (open) => this.setFollowAdOpen(open);
    featureCommands.dominoesWon = () => this.features.record('dominoWins', 1);
    featureCommands.setShopOpen = (kind) => this.setShopOpen(kind);
    featureCommands.setFollowAdOpen = (open) => this.setFollowAdOpen(open);
    featureCommands.previewLook = (c) => this.foot.setLook(c);
    featureCommands.currentLook = () => this.character;
    featureCommands.buyLook = (c, price) => this.buyLook(c, price);
    featureCommands.startJob = (kind) => void this.features.startJob(kind);
    featureCommands.endJob = () => this.features.endJob();
    featureCommands.completedMissions = () => this.progress.toJSON().completed;
    featureCommands.exitPhoto = () => this.exitPhoto();
    featureCommands.photoRotate = (dy, dp) => this.photo.rotate(dy, dp);
    featureCommands.photoZoom = (f) => this.photo.zoom(f);
    featureCommands.photoPan = (r, f, dt) => this.photo.pan(r, f, dt);
    featureCommands.photoSetFov = (d) => this.photo.setFov(d);
    featureCommands.photoSetRoll = (d) => this.photo.setRoll(d);
    featureCommands.photoSetLook = (id) => this.setPhotoLook(id);
    featureCommands.photoSetHour = (h) => {
      if (this.photo.active) this.scrubPhotoHour(((h % 24) + 24) % 24);
    };
    featureCommands.photoState = () => this.photo.state(this.timeOfDay.hour);
    featureCommands.capturePhoto = async (shot) => {
      const ok = this.photo.active && (await this.photo.capture(shot));
      if (ok) {
        const d = this.camera.getWorldDirection(this.tmpDir);
        const c = this.camera.position;
        this.features.onPhoto({
          x: c.x,
          y: c.y,
          z: c.z,
          dirX: d.x,
          dirY: d.y,
          dirZ: d.z,
          fovDeg: this.camera.fov,
          aspect: this.camera.aspect,
        });
      }
      return ok;
    };
    gameCommands.signOut = () => void this.signOut();
    gameCommands.deleteAccount = () => this.deleteAccount();
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.director.setReducedMotion(motion.matches);
    motion.addEventListener('change', () => {
      this.director.setReducedMotion(motion.matches);
      this.chase.shakeScale = shakeScale(gameStore.getState().settings.cameraShake, motion.matches);
    });
  }

  /** What Continue resumes (null when there is no character yet). */
  private publishSave(): void {
    const c = this.character;
    if (!c) {
      gameStore.setState({ save: null });
      return;
    }
    gameStore.setState({
      save: summarize({ character: c, progress: this.progress.toJSON(), savedAt: this.savedAt }),
    });
  }

  /** Runs `fn` behind the black curtain: fade out, switch, fade back in. */
  private behindCurtain(fn: () => void): void {
    gameStore.setState({ curtain: true });
    setTimeout(() => {
      fn();
      // One more frame so the new shot is drawn before the curtain lifts.
      requestAnimationFrame(() => gameStore.setState({ curtain: false }));
    }, FRONT_DOOR.curtain * 1000);
  }

  /** Where a new game starts (`FRONT_DOOR.start`), in world metres. */
  private startPoint(): { x: number; z: number } {
    return this.city.projection.toLocal(FRONT_DOOR.start.lat, FRONT_DOOR.start.lon);
  }

  /** The point the title flyover circles: wherever the player is (the start point on a fresh start). */
  private titleCenter(): { x: number; y: number; z: number } {
    const p = this.playerPosition();
    return { x: p.x, y: this.city.coarseHeight(p.x, p.z), z: p.z };
  }

  private showTitle(): void {
    this.creator = false;
    this.director.title(this.titleCenter());
    this.footInput.releasePointer();
    gameStore.setState({ session: 'title', intro: null, mapOpen: false, settingsOpen: false, aiming: false });
    this.setPaused(false);
  }

  private continueGame(): void {
    if (gameStore.getState().session !== 'title' || !this.character) return;
    gameStore.setState({ session: 'intro', intro: null });
    this.director.glide(FRONT_DOOR.continueGlide);
    if (!this.director.active) this.beginPlay(true);
  }

  private newGame(): void {
    if (gameStore.getState().session !== 'title') return;
    this.behindCurtain(() => {
      // A double click queues two curtains: the second finds the studio already open.
      if (gameStore.getState().session !== 'title') return;
      const p = this.playerPosition();
      const start = this.startPoint();
      // A new game starts at the start point: come back there on foot first.
      if (Math.hypot(p.x - start.x, p.z - start.z) > 60 || this.mode !== 'foot') {
        if (this.mode === 'drive') this.parkCar();
        if (this.mode !== 'foot') this.setMode('foot');
        this.fastTravel(start, null);
        this.pendingSpawn = { ...start };
      }
      this.openStudio();
    });
  }

  private openStudio(): void {
    this.setCreator(true);
    this.studioPosed = false;
    this.director.studio();
    gameStore.setState({ session: 'create', studioZoom: 0 });
  }

  private cancelCreator(): void {
    if (gameStore.getState().session !== 'create' || !this.frontDoor) return;
    this.behindCurtain(() => {
      if (gameStore.getState().session !== 'create') return;
      if (this.character) this.foot.setLook(this.character);
      this.showTitle();
    });
  }

  /** Into play: the HUD comes up; a returning player gets the next chapter's card and marker. */
  private beginPlay(returning: boolean): void {
    this.director.stop();
    this.setCreator(false);
    gameStore.setState({ session: 'playing', intro: null });
    if (returning) this.applyStartPoint();
    // Back from Quit to title in the middle of a job: it simply carries on.
    if (!returning || this.missions.current || !this.storyOn) return;
    // A returning player in the middle of the story: resume the saved checkpoint, or the next chapter's card and
    // "Next: talk to …" with a marker.
    const saved = this.progress.checkpoint;
    const resumed = saved ? this.missions.resume(saved.mission, saved.step) : [];
    if (resumed.length) this.resumeMission(saved?.step ?? 0, resumed);
    else {
      if (saved) this.progress.setCheckpoint(null);
      const next = this.missions.nextChapter();
      if (next?.chapter !== undefined && this.mode !== 'fly') this.showChapterCard(next.chapter, next.titleKey);
    }
  }

  /** Continue: a feature module may say where and how the player resumes (G04, G13). */
  private applyStartPoint(): void {
    if (this.missions.current) return;
    const p = this.features.startPoint();
    if (!p) return;
    const b = this.city.manifest.bounds;
    if (!(p.x >= b.minX && p.x <= b.maxX && p.z >= b.minZ && p.z <= b.maxZ)) {
      console.warn('feature start point outside the city, ignored', p);
      return;
    }
    if (p.hour !== undefined) this.setTime(((p.hour % 24) + 24) % 24, false);
    if (p.health !== undefined || p.armor !== undefined) {
      this.combat.restoreVitals(p.health ?? this.combat.health, p.armor ?? this.combat.armor);
    }
    if (p.mode === 'drive') this.setMode('drive');
    this.fastTravel({ x: p.x, z: p.z }, null);
    if (p.mode !== 'drive') this.pendingFootExact = { x: p.x, z: p.z, yaw: p.yaw ?? this.orbit.yaw };
  }

  /** New game, studio confirmed: the chapter card over a high shot of the square, then down to Mam Rahim. */
  private startIntro(first: Mission | null): void {
    this.introMission = first;
    this.behindCurtain(() => {
      this.setCreator(false);
      if (first) this.standBeside(first.giver);
      const at = first ? this.giverLatLon(first.giver) : null;
      const g = at ? this.city.projection.toLocal(at.lat, at.lon) : this.playerPosition();
      this.director.establish({ x: g.x, y: this.city.coarseHeight(g.x, g.z), z: g.z }, FRONT_DOOR.title.startHeading);
      gameStore.setState({
        session: 'intro',
        intro: { stage: 'establish', chapter: first?.chapter ?? 1, titleKey: first?.titleKey ?? 'story.title' },
      });
    });
  }

  private skipIntro(): void {
    if (gameStore.getState().session !== 'intro') return;
    // The glide may end on its own behind the curtain (finishIntro then already ran): only finish once.
    this.behindCurtain(() => {
      if (gameStore.getState().session === 'intro') this.finishIntro();
    });
  }

  private finishIntro(): void {
    const glidingIn = gameStore.getState().intro === null;
    this.beginPlay(glidingIn);
    const m = this.introMission;
    this.introMission = null;
    if (m?.autoStart && !glidingIn && this.storyOn) {
      this.pendingAutoStart = { id: m.id, at: performance.now() + FRONT_DOOR.intro.talkDelay * 1000 };
      this.cardShownFor = m.id;
    }
  }

  private onDirectorEvent(e: DirectorEvent): void {
    if (e === 'establishDone') {
      const intro = gameStore.getState().intro;
      if (intro) gameStore.setState({ intro: { ...intro, stage: 'arrive' } });
      this.director.glide(FRONT_DOOR.intro.arrive);
    } else if (e === 'glideDone' && gameStore.getState().session === 'intro') {
      this.finishIntro();
    }
  }

  private async quitToTitle(): Promise<void> {
    // Close what holds the world first (a shop puts the old look back).
    if (featureStore.getState().shopOpen) this.setShopOpen(null);
    this.exitPhoto();
    featureStore.setState({ phoneOpen: false, dominoesOpen: false });
    if (gameStore.getState().session !== 'playing' || !this.frontDoor) return;
    gameStore.setState({ settingsOpen: false, mapOpen: false });
    this.setPaused(false);
    this.behindCurtain(() => this.showTitle());
    await this.saveProgress(true);
    this.publishSave();
  }

  private async signOut(): Promise<void> {
    await this.saveProgress(true);
    try {
      await this.account?.logout();
    } finally {
      location.assign('/?auth=signedOut');
    }
  }

  private async deleteAccount(): Promise<boolean> {
    const online = this.account?.online ?? false;
    try {
      await this.account?.deleteData();
    } catch (err) {
      console.warn('account not deleted', err);
      return false;
    }
    // Nothing may be saved again from this page: the data is gone.
    this.account = null;
    location.assign(online ? '/?auth=deleted' : '/?auth=erased');
    return true;
  }

  /** Overrides the camera with the front door's shot (title, studio, intro, glide); keeps streaming around it. */
  private directCamera(dt: number): void {
    if (!this.director.active) {
      const c = this.featureCamera;
      if (!this.features.camera(dt, c)) return;
      this.camera.position.set(c.x, c.y, c.z);
      this.camera.lookAt(c.targetX, c.targetY, c.targetZ);
      if (this.camera.fov !== c.fovDeg) {
        this.camera.fov = c.fovDeg;
        this.camera.updateProjectionMatrix();
      }
      this.camera.updateMatrixWorld();
      return;
    }
    if (this.director.shot === 'studio' && this.foot.active && !this.pendingFoot && !this.travel) {
      if (!this.studioPosed) {
        const f = this.foot.position;
        this.foot.setActive(true, f.x, f.y, f.z, (-FRONT_DOOR.studio.heading * Math.PI) / 180);
        this.studioPosed = true;
      }
      this.director.setSubject(this.foot.renderFeet, this.foot.yaw);
    }
    const live = this.livePoseTmp;
    live.position.copy(this.camera.position);
    this.camera.getWorldDirection(live.target).multiplyScalar(20).add(this.camera.position);
    const livePose: Pose = { position: live.position, target: live.target, fov: this.camera.fov };
    const rtl = document.documentElement.dir === 'rtl';
    const s = FRONT_DOOR.studio;
    // Phones give the panel about half the screen: the character moves further over to stay in view.
    const compact = window.innerWidth < s.compactWidth;
    const shift = (compact ? s.sideShiftCompact : s.sideShift) * (rtl ? 1 : -1);
    this.directorEvents.length = 0;
    const pose = this.director.update(dt, livePose, this.camera.aspect, shift, this.directorEvents);
    if (pose) {
      this.camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      this.camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
      if (this.camera.fov !== pose.fov) {
        this.camera.fov = pose.fov;
        this.camera.updateProjectionMatrix();
      }
      this.camera.updateMatrixWorld();
    }
    for (const e of this.directorEvents) this.onDirectorEvent(e);
  }

  /**
   * Saves when progress changed. One request at a time: a save asked for while one is in flight runs once that one
   * settles. A page-hide save (keepalive) goes out at once — the page may not live to see the other one finish.
   */
  private async saveProgress(keepalive: boolean): Promise<void> {
    if (this.saving && !keepalive) {
      this.saveQueued = true;
      return this.saving;
    }
    const run = this.saveNow(keepalive).finally(() => {
      if (this.saving !== run) return;
      this.saving = null;
      if (this.saveQueued) {
        this.saveQueued = false;
        void this.saveProgress(false);
      }
    });
    this.saving = run;
    return run;
  }

  private async saveNow(keepalive: boolean): Promise<void> {
    this.features.beforeSave();
    // The character goes first and is retried with every autosave until it lands: without it the next visit only
    // offers New Game, which would wipe the progress saved meanwhile.
    if (this.account && this.character && this.characterDirty) {
      try {
        await this.account.saveCharacter(this.character);
        this.characterDirty = false;
      } catch (err) {
        if (err instanceof SessionEndedError) {
          this.continueLocally();
          return;
        }
        this.warnStorageFull(err);
        console.warn('character not saved, will retry', err);
        gameStore.setState({ sync: { state: 'error', at: gameStore.getState().sync.at } });
        return;
      }
    }
    if (!this.account || this.progress.version === this.savedVersion) return;
    const version = this.progress.version;
    const online = this.account.online;
    if (online) gameStore.setState({ sync: { state: 'saving', at: gameStore.getState().sync.at } });
    try {
      await this.account.saveProgress(this.progress.toJSON(), keepalive);
      this.savedVersion = version;
      this.savedAt = Date.now();
      gameStore.setState({ sync: { state: online ? 'saved' : 'local', at: this.savedAt } });
    } catch (err) {
      if (err instanceof SessionEndedError) {
        this.continueLocally();
        return;
      }
      this.warnStorageFull(err);
      console.warn('progress not saved, will retry', err);
      gameStore.setState({ sync: { state: 'error', at: gameStore.getState().sync.at } });
    }
  }

  /** Tells the player once per session that this browser can't hold the save (it keeps retrying quietly). */
  private storageFullShown = false;
  private warnStorageFull(err: unknown): void {
    if (!(err instanceof StorageFullError) || this.storageFullShown) return;
    this.storageFullShown = true;
    gameStore.setState({ notice: 'storageFull' });
  }

  /**
   * The sign-in session ended mid-play: every cloud save would now be refused, and a reload would come back as a
   * guest. Keep playing on this browser's profile instead, so nothing is lost; signing in again offers to bring it
   * into the account (guest import).
   */
  private continueLocally(): void {
    if (!this.account?.online) return;
    console.warn('signed out: saving to this browser from now on');
    const local = new LocalBackend();
    this.account = local;
    const failed = (err: unknown): void => {
      this.warnStorageFull(err);
      console.warn('local save after sign-out failed', err);
    };
    if (this.character) local.saveCharacter(this.character).catch(failed);
    local.saveProgress(this.progress.toJSON()).catch(failed);
    this.characterDirty = false;
    this.savedVersion = this.progress.version;
    this.savedAt = Date.now();
    gameStore.setState({
      account: { ...(gameStore.getState().account ?? EMPTY_ACCOUNT), online: false, email: null, picture: null },
      sync: { state: 'local', at: this.savedAt },
    });
  }

  private setCreator(on: boolean): void {
    this.creator = on;
    if (on && this.mode !== 'foot') this.setMode('foot');
  }

  private async finishCreator(c: Character): Promise<void> {
    if (gameStore.getState().session !== 'create') return;
    this.foot.setLook(c);
    this.character = c;
    // A new game: the old save (if any) is replaced now that the new character is confirmed. Whatever the old game
    // left running (Quit to title keeps a mission or job going) ends with it.
    this.missions.abandon();
    this.combat.crews.clear();
    this.combat.police.clear();
    this.combat.heat.clear();
    liveBlips.enemies.length = 0;
    this.pendingAutoStart = null;
    this.progress.load(NEW_PROGRESS);
    this.features.sync();
    this.orbit.reset(this.foot.yaw);
    gameStore.setState({
      account: { ...(gameStore.getState().account ?? EMPTY_ACCOUNT), characterName: c.name },
    });
    // The story begins right here at Sara Square: Mam Rahim is waiting a step away.
    const first = this.storyOn ? this.missions.nextChapter() : null;
    if (this.frontDoor) this.startIntro(first);
    else {
      this.setCreator(false);
      if (first?.autoStart) {
        this.standBeside(first.giver);
        this.scheduleAutoStart(first, 2.2);
      }
      gameStore.setState({ session: 'playing' });
    }
    this.characterDirty = true;
    await this.saveProgress(false);
    this.publishSave();
  }

  /** Puts the player (on foot) a step in front of a street giver, facing them. */
  private standBeside(giverId: string): void {
    const at = giverById(giverId)?.at;
    if (!at || !('lat' in at) || this.mode !== 'foot') return;
    const g = this.city.projection.toLocal(at.lat, at.lon);
    const f = this.foot.position;
    const dx = f.x - g.x;
    const dz = f.z - g.z;
    const d = Math.hypot(dx, dz);
    const ux = d > 0.1 ? dx / d : 0;
    const uz = d > 0.1 ? dz / d : 1;
    const x = g.x + ux * 1.7;
    const z = g.z + uz * 1.7;
    const y = this.physics.groundHeight(x, z) ?? this.city.coarseHeight(x, z);
    const yaw = Math.atan2(ux, uz);
    this.foot.setActive(true, x, y + 0.05, z, yaw);
    // Camera a little to the side, so both faces are in view.
    this.orbit.reset(yaw + 0.5);
  }

  /** Settings panel: pauses the game like the map does. */
  /** The phone (FEATURE_GAP #7): a menu over the paused game, like the map. */
  private setPhoneOpen(open: boolean): void {
    const g = gameStore.getState();
    if (open && (this.travel || g.phase !== 'ready' || g.session !== 'playing' || this.photo.active)) return;
    // Any other menu (dominoes, a shop, the workshop dialog...) keeps the phone shut, as T is refused there.
    if (open && !featureStore.getState().phoneOpen && this.driveInput.menuOpen()) return;
    if (open) this.footInput.releasePointer();
    featureStore.setState({ phoneOpen: open });
    this.syncPause();
  }

  /**
   * Tailor / barber (FEATURE_GAP #10): the world stands still (like photo mode) and the camera turns to face the
   * player so each change shows at once. Closing without buying puts the old look back.
   */
  private setShopOpen(kind: ShopKind | null): void {
    const f = featureStore.getState();
    if (kind) {
      if (f.placeNear?.kind !== kind || f.shopOpen || f.phoneOpen || f.dominoesOpen || this.photo.active) return;
      if (this.missions.current !== null || !this.character || !this.photo.enter()) return;
      this.footInput.releasePointer();
      // The world stands still (no step runs), so mouse capture must be switched off here, not per step.
      this.footInput.enabled = false;
      this.photo.rotate(Math.PI, 0.1);
      this.photo.zoom(SHOP_CAMERA_ZOOM);
      this.loop.hold(true);
      featureStore.setState({ shopOpen: kind });
      return;
    }
    if (!f.shopOpen) return;
    if (this.character) this.foot.setLook(this.character);
    this.photo.exit();
    this.loop.hold(false);
    this.driveInput.consume(0);
    this.footInput.consume();
    this.driveInput.releaseAll();
    featureStore.setState({ shopOpen: null });
  }

  private buyLook(c: Character, price: number): boolean {
    if (!featureStore.getState().shopOpen || !this.progress.spend(price)) return false;
    this.character = c;
    this.foot.setLook(c);
    this.characterDirty = true;
    void this.saveProgress(false);
    this.publishSave();
    return true;
  }

  /** Teahouse dominoes (FEATURE_GAP #11): offered only while the player stands at a teahouse table. */
  private setDominoesOpen(open: boolean): void {
    if (open && (featureStore.getState().placeNear?.kind !== 'teahouse' || this.missions.current !== null)) return;
    // Any other menu (the phone, a shop, the map...) keeps the table shut, as for the phone.
    if (open && !featureStore.getState().dominoesOpen && this.driveInput.menuOpen()) return;
    if (open) {
      this.footInput.releasePointer();
      // A fresh match before the table renders: a match left won must never be reported again.
      newMatch(Date.now());
    }
    featureStore.setState({ dominoesOpen: open });
    this.syncPause();
  }

  /** Instagram follow card: pauses the game and frees the mouse so the button can be clicked. */
  private setFollowAdOpen(open: boolean): void {
    if (open) this.footInput.releasePointer();
    featureStore.setState({ followAdOpen: open });
    this.syncPause();
  }

  setSettingsOpen(open: boolean): void {
    if (open && (this.travel || gameStore.getState().phase !== 'ready')) return;
    if (open) this.footInput.releasePointer();
    gameStore.setState({ settingsOpen: open });
    // From the title the flyover keeps running behind the settings.
    this.syncPause();
  }

  updateSettings(patch: Partial<Settings>): void {
    // Freezing the clock without an hour holds it where it is now.
    const hold = patch.timeFrozen === true && patch.frozenHour === undefined ? { frozenHour: this.timeHours } : {};
    const prev = gameStore.getState().settings;
    const next = { ...prev, ...patch, ...hold };
    const refused = saveSettings(next);
    if (refused !== null) this.warnStorageFull(new StorageFullError(refused));
    gameStore.setState({ settings: next });
    this.applySettings(next);
    if (prev.storyMissions !== next.storyMissions) this.applyStoryMissions(next.storyMissions);
  }

  /** Story missions on (the default) or off (free roam: no auto-starts, no offers, no story markers). */
  private get storyOn(): boolean {
    return gameStore.getState().settings.storyMissions;
  }

  /** Givers with a job for the player (their markers and map blips); none in free roam. */
  private giverWork(): ReadonlySet<string> {
    return this.storyOn ? this.missions.giversWithWork(this.progress.level) : NO_GIVERS;
  }

  /**
   * Free roam switched on: a running mission is given up (as Abandon would: no reward), a pending auto-start and a
   * retry offer are dropped. Switched back on: the story's next step and markers come back; nothing starts by itself.
   */
  private applyStoryMissions(on: boolean): void {
    if (!on) {
      this.pendingAutoStart = null;
      this.missions.dismissRetry();
      const mission = this.missions.current;
      if (mission) {
        this.missions.abandon();
        this.toast('abandoned', mission.titleKey, 0, 0, 0);
        this.combat.crews.clear();
        liveBlips.enemies.length = 0;
        this.progress.setCheckpoint(null);
        void this.saveProgress(false);
      }
    }
    this.publishMission();
  }

  private applySettings(s: Settings): void {
    this.applyTimeSettings(s);
    this.audio.manager.setVolume('master', s.volume);
    this.audio.manager.setVolume('voice', s.voiceVolume);
    // "Effects" covers guns, impacts, footsteps and the car engine (G19).
    this.audio.manager.setVolume('sfx', s.sfxVolume);
    this.audio.manager.setVolume('engine', s.sfxVolume);
    this.audio.manager.setVolume('ambience', s.ambienceVolume);
    this.audio.manager.setMuted(s.muted);
    speech.setVolume(s.muted ? 0 : s.voiceVolume * s.volume);
    gameStore.setState({ muted: s.muted });
    this.flyInput.sensitivity = s.sensitivity;
    this.chase.shakeScale = shakeScale(s.cameraShake, matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.firstPerson = s.view === 'first';
    this.autoCentre = s.cameraAutoCentre;
    const crowdShare = CROWD_SHARE[s.crowd];
    if (
      s.drawDistance !== this.tierOverrides.drawDistance ||
      s.shadows !== this.tierOverrides.shadows ||
      crowdShare !== this.crowdShare
    ) {
      this.tierOverrides = { drawDistance: s.drawDistance, shadows: s.shadows };
      this.crowdShare = crowdShare;
      this.applyTier(this.tier.id);
    }
    if (this.opts.forcedTier) return;
    this.qualityLocked = s.quality !== 'auto';
    const sharp = this.touchDevice && s.phoneGraphics === 'sharp';
    const cap30 = s.fpsLimit === '30' || (s.fpsLimit === 'auto' && this.touchDevice);
    this.loop.minFrameMs = cap30 ? 1000 / 30 : 0;
    const governing = `${sharp}|${cap30}`;
    if (governing !== this.governing) {
      this.governing = governing;
      const base = sharp ? SHARP_PHONE_GOVERNOR : DEFAULT_GOVERNOR;
      // At a 30 FPS cap, 30 is on target: without these the governor would blur the picture chasing 50.
      this.governor = new ResolutionGovernor(cap30 ? { ...base, lowFps: 27, highFps: 32 } : base);
    }
    if (sharp !== this.sharpPhone) {
      this.sharpPhone = sharp;
      if (sharp && !this.qualityLocked) this.applyTier(sharpPhoneTier(this.tier.id));
      else this.applyPixelRatio();
    }
    if (s.quality !== 'auto' && s.quality !== this.tier.id) {
      this.governor.reset(1);
      this.applyTier(s.quality);
    } else if (s.quality !== 'auto' && this.governor.scale !== 1) {
      // Choosing the tier already in use: auto mode may have lowered the resolution, and a locked tier never
      // raises it again.
      this.governor.reset(1);
      this.applyPixelRatio();
    }
    const fixedScale = s.resolution === 'auto' ? null : Number(s.resolution) / 100;
    this.resolutionLocked = fixedScale !== null;
    if (fixedScale !== null && this.governor.scale !== fixedScale) {
      this.governor.reset(fixedScale);
      this.applyPixelRatio();
    }
  }

  /** Look-at point for photo mode: the player's head on foot, the car's roof in a vehicle. */
  private photoFocus(out: { x: number; y: number; z: number }): boolean {
    if (this.mode === 'drive' && this.car && !this.carParked) {
      const p = this.car.renderPos;
      out.x = p.x;
      out.y = p.y + PHOTO_MODE.focusHeightCar;
      out.z = p.z;
      return true;
    }
    if (this.mode === 'foot' && this.foot.active) {
      const f = this.foot.renderFeet;
      out.x = f.x;
      out.y = f.y + PHOTO_MODE.focusHeightFoot;
      out.z = f.z;
      return true;
    }
    return false;
  }

  /** P / the pause-menu button: freezes the simulation, keeps drawing, and hands the camera to the photo orbit. */
  private enterPhoto(): void {
    const g = gameStore.getState();
    const blocked =
      g.phase !== 'ready' ||
      g.session !== 'playing' ||
      g.mapOpen ||
      g.settingsOpen ||
      this.paused ||
      this.frozen ||
      this.contextLost ||
      this.travel !== null ||
      this.creator ||
      this.combat.isKnockedOut ||
      this.missions.dialogue !== null ||
      this.interiors.inside(this.foot.position.x, this.foot.position.y, this.foot.position.z) !== null;
    if (blocked || this.photo.active || !this.photo.enter()) return;
    this.footInput.releasePointer();
    this.footInput.enabled = false;
    this.loop.hold(true);
    this.photoHour = this.timeOfDay.hour;
    featureStore.setState({ photoMode: true });
  }

  /**
   * Photo time slider: lights, signs and event props follow every tick, but the sky re-bakes at most every
   * `SKY_REBAKE_MS` with a trailing bake for the last tick (each bake is a full environment render).
   */
  private scrubPhotoHour(hour: number): void {
    this.timeOfDay.setHour(hour);
    const wait = SKY_REBAKE_MS - (performance.now() - this.photoBakeAt);
    if (wait <= 0) {
      this.photoBakeAt = performance.now();
      this.timeOfDay.invalidateEnvironment();
    } else if (this.photoBakeTimer === 0) {
      this.photoBakeTimer = window.setTimeout(() => {
        this.photoBakeTimer = 0;
        if (this.photo.active) this.scrubPhotoHour(this.timeOfDay.hour);
      }, wait);
    }
    this.stepTimeOfDay(0);
    // The sim (and so `CityEvents.update`) is held in photo mode: Newroz bonfires and bulbs must follow the scrub.
    this.cityEvents.refresh(this.timeOfDay.hour, this.focus.x, this.focus.z);
  }

  private setPhotoLook(id: PhotoLookId): void {
    this.photoLook = id;
    if (this.baseGrade) this.timeTargets.grade(this.baseGrade);
  }

  private exitPhoto(): void {
    if (!this.photo.active) return;
    this.photo.exit();
    // A trailing sky bake still pending would be dropped (it checks photo.active): bake now, or the sky keeps a
    // scrubbed hour when the slider came back to the start hour (no setTime below).
    if (this.photoBakeTimer !== 0) {
      window.clearTimeout(this.photoBakeTimer);
      this.photoBakeTimer = 0;
      this.timeOfDay.invalidateEnvironment();
    }
    this.setPhotoLook('none');
    if (this.timeOfDay.hour !== this.photoHour) this.setTime(this.photoHour, false);
    this.loop.hold(false);
    // Keys, clicks and wheel notches made while the simulation stood still must not fire on the first step.
    this.driveInput.consume(0);
    this.footInput.consume();
    this.flyInput.consume();
    // Keys still held from panning the view (W A S D) must be pressed again to drive or walk.
    this.driveInput.releaseAll();
    this.flyInput.releaseAll();
    this.governor.reset();
    featureStore.setState({ photoMode: false });
  }

  /**
   * A feature input action from its key, the pad (sent as that key) or a touch button. Ignored while any menu,
   * panel or photo mode is up, outside play, and while typing.
   */
  private featureAction(a: FeatureAction): void {
    const f = featureStore.getState();
    if (this.driveInput.menuOpen() || this.paused || this.travel) return;
    if (a === 'usePlace') {
      const place = f.placeNear;
      if (!place) return;
      if (place.kind === 'teahouse') this.setDominoesOpen(true);
      else if (place.kind === 'tailor' || place.kind === 'barber') this.setShopOpen(place.kind);
      else this.features.usePlace(place.kind);
      return;
    }
    this.features.action(a);
  }

  /** Opens (an id) or closes (null) a feature module's panel; the game pauses behind it like the phone. */
  private setFeaturePanel(id: string | null): void {
    const g = gameStore.getState();
    if (id !== null && (this.travel || g.phase !== 'ready' || g.session !== 'playing' || this.photo.active)) return;
    if (id !== null) this.footInput.releasePointer();
    featureStore.setState({ panel: id });
    this.syncPause();
  }

  /** Paused while any menu is over the game: map, pause menu (while playing), phone, dominoes or a feature panel. */
  private syncPause(): void {
    const g = gameStore.getState();
    const f = featureStore.getState();
    this.setPaused(
      g.mapOpen ||
        (g.settingsOpen && g.session === 'playing') ||
        f.phoneOpen ||
        f.dominoesOpen ||
        f.panel !== null ||
        f.followAdOpen ||
        screenHold.getState().rotate,
    );
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    // The game's sounds go quiet under the menu; the context keeps running so menu clicks still play (the page
    // being hidden suspends it separately, see GameAudio).
    this.audio.manager.setGamePaused(paused);
    if (paused) {
      // The loop stops, so the wheel can't close itself: no menu may leave the game in slow motion.
      this.closeWheel(false, true);
      this.loop.stop();
    } else {
      // Keys pressed in the menu (Space on a button, F, R, digits) were queued for the game: drop them.
      this.driveInput.consume(0);
      this.footInput.consume();
      this.flyInput.consume();
      this.loop.start();
      this.governor.reset();
    }
  }

  /**
   * The map's fast-travel button: allowed any time, mid-mission and while wanted too (owner's call, 2026-11-08). A
   * running story mission carries on from the new spot; a side job (delivery, fare) ends, since the trip would be free.
   * Heat stays: the police lose sight of the player but stay on alert.
   */
  private requestFastTravel(p: MapPoint, labelKey: string | null, footHeading?: number, footPitch?: number): void {
    if (this.travel || this.combat.isKnockedOut) return;
    this.features.endJob('travel');
    if (footHeading === undefined) {
      this.fastTravel(p, labelKey);
      return;
    }
    // A landmark's viewing spot: on foot (the car stays parked where it was), facing the landmark, looking up to frame it.
    this.setMode('foot');
    this.fastTravel(p, labelKey);
    const pitch = footPitch === undefined ? undefined : (footPitch * Math.PI) / 180;
    this.pendingFootExact = { x: p.x, z: p.z, yaw: (-footHeading * Math.PI) / 180, pitch };
  }

  /**
   * Fast travel to a map point: the screen goes dark, the destination streams in around it, the car is put on the
   * nearest road there (or the fly camera above it), then the screen fades back in. Unguarded: used by the game
   * itself (respawn, retry, resume, probes).
   */
  fastTravel(p: MapPoint, labelKey: string | null): void {
    const b = this.city.manifest.bounds;
    const x = Math.max(b.minX + 60, Math.min(b.maxX - 60, p.x));
    const z = Math.max(b.minZ + 60, Math.min(b.maxZ - 60, p.z));
    this.setMapOpen(false);
    this.pendingFootExact = null;
    this.travel = { x, z, t0: performance.now(), settled: 0 };
    gameStore.setState({ travel: 'loading', travelProgress: 0, travelLabel: labelKey });
    const ground = this.city.coarseHeight(x, z);
    this.fly.set(x, ground + 45, z + 35, 0, -0.55);
    this.fly.apply(1);
    // The car left behind would lose its ground once the chunks around it stream out.
    if (this.mode !== 'fly') this.parkCar();
    if (this.mode === 'foot') this.foot.setActive(false);
    const pending = travelSpawns(this.mode, { car: this.pendingSpawn, foot: this.pendingFoot }, { x, z });
    this.pendingSpawn = pending.car;
    this.pendingFoot = pending.foot;
    this.governor.reset();
  }

  toggleMute(): void {
    this.updateSettings({ muted: !gameStore.getState().settings.muted });
  }

  /** Puts the car on the nearest real road (right-hand lane) to (x, z). */
  requestCarAt(x: number, z: number): void {
    this.pendingSpawn = { x, z };
    if (this.mode === 'drive') this.holdViewOver(x, z);
  }

  /** Parks the free camera above (x, z), so streaming loads there while nothing else holds the view. */
  private holdViewOver(x: number, z: number): void {
    const ground = this.city.coarseHeight(x, z);
    this.fly.set(x, ground + 12, z + 10, 0, -0.4);
    this.fly.apply(1);
  }

  /** Every chunk within `radius` of (x, z) is loaded. */
  private nearSettled(x: number, z: number, radius = TRAVEL_RADIUS): boolean {
    return this.city.chunks.wanted(x, z, radius).every((k) => this.city.chunks.isLoaded(k));
  }

  /** Disables the car's body and hides it (its ground may be about to unload). */
  private parkCar(): void {
    if (!this.car || this.carParked) return;
    this.car.vehicle.body.setEnabled(false);
    this.car.visual.root.visible = false;
    this.carParked = true;
  }

  private unparkCar(): void {
    if (!this.car || !this.carParked) return;
    this.car.vehicle.body.setEnabled(true);
    this.car.visual.root.visible = true;
    this.carParked = false;
  }

  /** Probe: the player's own body is already the realistic one. */
  get playerWearsRealistic(): boolean {
    return this.foot.wearsRealistic;
  }

  /** Every chunk within the current radius of the focus point is loaded (loading screen and e2e). */
  chunksSettled(): boolean {
    return this.ringLoaded() && this.pendingSpawn === null;
  }

  private ringLoaded(): boolean {
    const ring = this.startRing();
    return ring.loaded === ring.needed;
  }

  /** The blocks within `radius` of the focus point, and how many of them are in. */
  private startRing(radius = this.tier.chunkRadius): { needed: number; loaded: number } {
    const chunks = this.city.chunks;
    const want = chunks.wanted(this.focus.x, this.focus.z, radius);
    let loaded = 0;
    for (const k of want) if (chunks.isLoaded(k)) loaded++;
    return { needed: want.length, loaded };
  }

  get carState(): { x: number; y: number; z: number; speedKmh: number; gear: number; grounded: boolean } | null {
    if (!this.car || this.carParked) return null;
    const p = this.car.vehicle.body.translation();
    const s = this.car.vehicle.state;
    return { x: p.x, y: p.y, z: p.z, speedKmh: s.speed * 3.6, gear: s.gear, grounded: s.grounded };
  }

  /** On-foot state for the debug panel and Playwright probes. */
  get footState(): {
    x: number;
    y: number;
    z: number;
    weapon: string;
    mag: number;
    reserve: number;
    heat: number;
    health: number;
    crouched: boolean;
  } | null {
    if (this.mode !== 'foot' || !this.foot.active) return null;
    const p = this.foot.position;
    const ammo = this.combat.arsenal.ammo();
    return {
      x: p.x,
      y: p.y,
      z: p.z,
      weapon: this.combat.arsenal.current.id,
      mag: ammo.mag,
      reserve: ammo.reserve,
      heat: this.combat.heat.level,
      health: this.combat.health,
      crouched: this.foot.crouched,
    };
  }

  /** Probe: points the on-foot camera at the nearest adult pedestrian (chest); returns their distance. */
  aimAtNearestPed(): number | null {
    const f = this.foot.position;
    const t = this.life.peds.nearestTarget(f.x, f.z, 4);
    if (!t) return null;
    const c = this.camera.position;
    const dx = t.x - c.x;
    const dz = t.z - c.z;
    this.aimAt(Math.atan2(-dx, -dz), Math.atan2(t.y + 1.2 - c.y, Math.hypot(dx, dz)));
    return t.distance;
  }

  /**
   * Probe: stands the player at arm's length from an adult and faces them — the same one each call while they
   * stay on their feet, then the nearest next one. False if nobody is near.
   */
  standByPed(): boolean {
    if (this.mode !== 'foot') return false;
    const f = this.foot.position;
    const kept = this.probePed >= 0 ? this.life.peds.standingAt(this.probePed) : null;
    const near = kept ? null : this.life.peds.nearestTarget(f.x, f.z, 0);
    if (near && near.distance <= 80) this.probePed = near.index;
    const t = kept ?? (near && near.distance <= 80 ? near : null);
    if (!t) return false;
    const dx = t.x - f.x;
    const dz = t.z - f.z;
    const d = Math.hypot(dx, dz) || 1;
    this.foot.setActive(true, t.x - (dx / d) * 0.9, t.y + 0.1, t.z - (dz / d) * 0.9, this.foot.yaw);
    this.aimAt(Math.atan2(-dx, -dz), 0);
    return true;
  }

  /** Probe: puts the player on foot beside the nearest takeable traffic car; false if there is none. */
  standByTraffic(): boolean {
    const f = this.foot.position;
    const c = this.life.traffic.nearestTakeable(f.x, f.z);
    if (!c || this.mode !== 'foot') return false;
    this.foot.setActive(true, c.x + 2.2 * c.dz, c.y + 0.1, c.z - 2.2 * c.dx, this.foot.yaw);
    return true;
  }

  /**
   * Probe: stands the player (on foot) next to a job giver, an interior's street door, a spot inside a room, or on
   * a map position. Returns false while that place isn't available yet.
   */
  probeGoTo(
    target: { giver: string } | { door: string } | { interior: string; spot: string } | { lat: number; lon: number },
  ): boolean {
    if (this.mode !== 'foot') return false;
    let p: { x: number; y: number; z: number } | null = null;
    if ('lat' in target) {
      const q = this.city.projection.toLocal(target.lat, target.lon);
      const y = this.physics.groundHeight(q.x, q.z);
      p = y === null ? null : { x: q.x, y, z: q.z };
    } else if ('giver' in target) {
      const g = this.givers.positions().find((x) => x.id === target.giver);
      if (g) {
        const y = this.physics.groundHeight(g.x + 1.5, g.z);
        p = y === null ? null : { x: g.x + 1.5, y, z: g.z };
        const inRoom = giverById(target.giver)?.at;
        if (inRoom && 'interior' in inRoom) p = this.interiors.spot(inRoom.interior, inRoom.spot);
        if (p && inRoom && 'interior' in inRoom) p = { ...p, x: p.x + 1.2 };
      }
    } else if ('door' in target) {
      const d = this.interiors.doorPosition(target.door);
      p = d ? { ...d, x: d.x + 0.6, z: d.z + 0.6 } : null;
    } else {
      const sp = this.interiors.spot(target.interior, target.spot);
      p = sp ? { ...sp, x: sp.x + 1.2 } : null;
    }
    if (!p) return false;
    this.foot.setActive(true, p.x, p.y + 0.05, p.z, this.foot.yaw);
    return true;
  }

  /** Probe: the current job, its step and objective, the story's next chapter, and saved progress. */
  get missionProbe(): {
    current: string | null;
    step: string | null;
    objective: string | null;
    enemiesLeft: number | null;
    nextChapter: string | null;
    retry: string | null;
    interior: string | null;
    progress: Progress;
  } {
    const f = this.foot.position;
    const obj = this.missions.objective(this.markerWorld());
    return {
      current: this.missions.current?.id ?? null,
      step: this.missions.currentStep?.kind ?? null,
      objective: obj?.textKey ?? null,
      enemiesLeft: obj?.enemiesLeft ?? null,
      nextChapter: this.missions.nextChapter()?.id ?? null,
      retry: this.missions.retryOffer?.mission.id ?? null,
      interior: this.interiors.inside(f.x, f.y, f.z),
      progress: this.progress.toJSON(),
    };
  }

  /**
   * Probe (`?probe` only): jumps the story to a chapter — earlier chapters count as done — and starts it where the
   * player stands. False for an unknown chapter id.
   */
  probeStory(id: string): boolean {
    const target = STORY_CHAPTERS.find((m) => m.id === id);
    if (!target || target.chapter === undefined) return false;
    this.missions.abandon();
    this.pendingAutoStart = null;
    this.combat.crews.clear();
    this.combat.heat.clear();
    this.combat.police.clear();
    for (const m of STORY_CHAPTERS) if ((m.chapter ?? 0) < (target.chapter ?? 0)) this.progress.complete(m.id);
    this.handleMissionEvents(this.missions.start(id));
    return true;
  }

  /** Probe: fast travel to a map position (on foot or in the car, whichever the player is). */
  probeTravel(lat: number, lon: number): void {
    const p = this.city.projection.toLocal(lat, lon);
    this.fastTravel({ x: p.x, z: p.z }, null);
  }

  /** Probe: points the on-foot camera at the nearest standing crew member (chest); returns their distance. */
  aimAtNearestCrew(): number | null {
    const f = this.foot.position;
    const t = this.combat.crews.nearest(f.x, f.z);
    if (!t) return null;
    const c = this.camera.position;
    const dx = t.x - c.x;
    const dz = t.z - c.z;
    this.aimAt(Math.atan2(-dx, -dz), Math.atan2(t.y + 1.2 - c.y, Math.hypot(dx, dz)));
    return t.distance;
  }

  /** Probe: crew members standing, whether they are fighting, and the player's health. */
  get crewProbe(): { alive: number; alerted: boolean; health: number; animals: number } {
    return {
      alive: this.combat.crews.alive,
      alerted: this.combat.crews.isAlerted,
      health: this.combat.health,
      animals: this.life.animals.count,
    };
  }

  /** Probe: player damage (Playwright knocks the player out with it). */
  get combatProbe(): Pick<Combat, 'takeDamage'> {
    return this.combat;
  }

  /** Probe: knocked-out pedestrians currently lying in the street. */
  get pedsDown(): number {
    return this.life.peds.downCount;
  }

  /** Probe: the player's current police / F prompt state. */
  get hudProbe(): { mode: GameMode; prompt: string | null; heat: number; police: number; hits: number } {
    return {
      mode: this.mode,
      prompt: this.promptNow(),
      heat: this.combat.heat.level,
      police: this.combat.police.count,
      hits: this.combat.hitsDealt,
    };
  }

  /** What stops a camera ray: a physics collider (but `exclude`) or a drawn landmark surface, whichever is nearer. */
  private cameraRay(from: Vector3, dir: Vector3, max: number, exclude: RAPIER.RigidBody): number | null {
    const hit = this.physics.castRay(from, dir, max, exclude);
    return this.city.landmarks.castRay(from, dir, hit ?? max) ?? hit;
  }

  /** Points the on-foot camera (Playwright probes): yaw in radians, 0 = north. */
  aimAt(yaw: number, pitch: number): void {
    this.orbit.yaw = yaw;
    this.orbit.pitch = pitch;
  }

  dropBall(): void {
    const dir = this.camera.getWorldDirection(new Vector3());
    const p = this.camera.position.clone().addScaledVector(dir, 20);
    const body = this.physics.spawnBall(p.x, p.y + 10, p.z, 1.5);
    const mesh = new Mesh(this.ballGeometry, this.ballMaterial);
    this.scene.add(mesh);
    this.balls.push({ body, mesh });
  }

  get ballHeights(): number[] {
    return this.balls.map((b) => b.body.translation().y);
  }

  // ── Internals ──────────────────────────────────────────────────────────────────────────────────

  /** Nearest loaded road (right-hand lane centre, facing along the road), or null if nav isn't loaded there yet. */
  private roadPoseNear(x: number, z: number): { x: number; z: number; yaw: number } | null {
    const hit = this.city.nav.nearestEdge(x, z);
    if (!hit || hit.distance > 250) return null;
    const pose = samplePolyline(
      hit.edge.points,
      0,
      hit.edge.lengths,
      Math.max(4, Math.min(hit.edge.length - 4, hit.s)),
      {
        x: 0,
        y: 0,
        z: 0,
        dx: 0,
        dz: 1,
      },
    );
    const laneOffset = hit.edge.width / 4;
    return {
      x: pose.x - pose.dz * laneOffset,
      z: pose.z + pose.dx * laneOffset,
      yaw: Math.atan2(-pose.dx, -pose.dz),
    };
  }

  private chaseYaw(): number {
    const d = this.camera.getWorldDirection(this.tmpDir);
    return Math.atan2(-d.x, -d.z);
  }

  /** Spawns (or moves) the car once the terrain collider under the spawn point exists. */
  private trySpawnCar(): void {
    const target = this.pendingSpawn;
    if (!target) return;
    // Fast travel waits for the destination so the car lands on the nearest road, not the first one streamed in.
    const settled = this.nearSettled(target.x, target.z);
    if (this.travel && !settled) return;
    let sp = this.roadPoseNear(target.x, target.z);
    // Off-road destination (park, hillside): put the car on the ground right there.
    if (!sp && settled) sp = { x: target.x, z: target.z, yaw: 0 };
    if (!sp) return;
    const ground = this.physics.staticGroundHeight(sp.x, sp.z);
    if (ground === null) return;
    const y = ground + 0.85;
    if (this.car) {
      this.car.vehicle.body.setEnabled(true);
      this.car.place(sp.x, y, sp.z, sp.yaw);
      this.car.visual.root.visible = true;
      this.carParked = false;
      this.chase.reset();
    } else {
      this.car = new PlayerCar(this.physics, vehicleClass(PLAYER_CLASS), 0, this.scene, sp.x, y, sp.z, sp.yaw);
    }
    this.pendingSpawn = null;
  }

  /** Puts the player on foot at the nearest walkable spot to `pendingFoot` once the ground there exists. */
  private trySpawnFoot(): void {
    const target = this.pendingFoot;
    if (!target) return;
    const settled = this.nearSettled(target.x, target.z);
    if (!settled) return;
    const exact = this.pendingFootExact;
    const near = exact
      ? nearestOnWalks(this.city.nav.walkList(), exact.x, exact.z, RESUME_WALK_RADIUS_M, this.walkPoint)
      : null;
    const end = near?.found ? near : this.city.nav.nearestWalkEnd(target.x, target.z, 120, -1, 0.5);
    const road = end ? null : this.roadPoseNear(target.x, target.z);
    const x = end ? end.x : road ? road.x : target.x;
    const z = end ? end.z : road ? road.z : target.z;
    const ground = this.physics.staticGroundHeight(x, z);
    if (ground === null) return;
    let yaw = exact ? exact.yaw : this.orbit.yaw;
    let pitch = exact?.pitch;
    const goal = this.faceObjective ? this.missions.objective(this.markerWorld())?.target : null;
    if (goal && Math.hypot(goal.x - x, goal.z - z) > 1) {
      yaw = Math.atan2(x - goal.x, z - goal.z);
      pitch = undefined;
    }
    this.pendingFootExact = null;
    this.faceObjective = false;
    this.foot.setActive(true, x, ground + 0.05, z, yaw);
    this.orbit.reset(yaw, pitch);
    this.pendingFoot = null;
  }

  private applyTier(id: TierId): void {
    this.tier = effectiveTier(TIERS[id], this.tierOverrides);
    this.camera.far = this.tier.viewDistance;
    this.camera.updateProjectionMatrix();
    (this.scene.fog as FogExp2).density = LIGHTING.hazeDensity[id];
    this.haze.set(LIGHTING.hazeDensity[id], this.tier.viewDistance);
    this.postfx.setTier(id);
    this.applyPixelRatio();
    this.applyEnvironment(id);
    this.clouds.setTier(id);
    const size = this.tier.shadowMapSize;
    this.renderer.shadowMap.enabled = size > 0;
    this.sun.castShadow = size > 0;
    this.sun.shadow.autoUpdate = LIGHTING.shadow[id].refreshEvery === 1;
    this.sun.shadow.needsUpdate = true;
    this.applyShadowBias();
    if (size > 0 && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.applyCascades(size > 0 ? LIGHTING.shadow.cascades[id] : [], size);
    this.life?.setTier(id, this.crowdShare);
    this.givers.setTier(id);
    this.missionProps.setTier(id);
    this.cityEvents.setTier(id);
    this.city.setTier(id);
    this.lamps?.setTier(id);
    gameStore.setState({ tier: id });
  }

  /**
   * Cascaded sun shadows (three's CSMShadowNode) for a split list, or the single shadow box for an empty one. A light
   * node keeps the first shadow node it was built with, so a change swaps in a fresh sun (same colour, shadow
   * settings and target): the materials then rebuild their lighting once, as on any tier change.
   */
  private applyCascades(splits: readonly number[], mapSize: number): void {
    const key = `${splits.join(',')}@${mapSize}`;
    if (key === this.cascadeKey) return;
    this.cascadeKey = key;
    const old = this.sun;
    const sun = new DirectionalLight(old.color, old.intensity);
    sun.position.copy(old.position);
    sun.target = old.target;
    sun.castShadow = old.castShadow;
    sun.shadow.copy(old.shadow);
    this.csm?.dispose();
    this.csm = null;
    if (splits.length > 0) {
      const far = splits[splits.length - 1];
      const csm = new SharedCsmShadowNode(sun, {
        cascades: splits.length,
        maxFar: far,
        mode: 'custom',
        customSplitsCallback: (_n, _near, camFar, breaks) => {
          for (const d of splits) breaks.push(Math.min(1, d / camFar));
        },
      });
      sun.shadow.shadowNode = csm;
      this.csm = csm;
    }
    this.scene.remove(old);
    old.dispose();
    this.scene.add(sun);
    this.sun = sun;
    this.timeTargets = { ...this.timeTargets, sun };
  }

  /** Sky image-based light for this tier (built on first use); off where the tier's intensity is 0. */
  private applyEnvironment(id: TierId): void {
    const strength = LIGHTING.environmentIntensity[id];
    if (strength > 0) this.scene.environment = this.timeOfDay.environmentFor(this.bakeSky);
    else {
      this.timeOfDay.releaseEnvironment(this.scene);
      this.skyBaker.dispose();
    }
    this.scene.environmentIntensity = strength;
  }

  /** Day length and the frozen clock from the settings; a probe's fixed hour (`?time=`) wins. */
  private applyTimeSettings(s: Settings): void {
    const clock = this.timeOfDay.clock;
    clock.dayMinutes = TIME_OF_DAY.dayMinutes[s.daySpeed];
    if (this.opts.fixedHour !== undefined && this.opts.fixedHour !== null) return;
    // Only a change of the time settings themselves moves the clock (a volume change keeps a `setTime` hold).
    const key = `${s.timeFrozen}:${s.frozenHour}`;
    if (key === this.appliedTimeKey) return;
    this.appliedTimeKey = key;
    if (s.timeFrozen) {
      this.timeOfDay.setHour(s.frozenHour);
      this.stepTimeOfDay(0);
    }
    clock.frozen = s.timeFrozen;
  }

  /** Last applied `timeFrozen:frozenHour` pair. */
  private appliedTimeKey = '';

  /** Advances the day/night cycle and applies it to the lights, exposure, grade and shadow direction. */
  private stepTimeOfDay(dt: number): void {
    // Weather first: rain greys the sky (time of day), wets the streets (shared uniforms) and thickens the haze.
    this.weather = stepWeather(this.weather, dt, WEATHER, Math.random, this.opts.weather ?? null);
    WEATHER_UNIFORMS.rain.value = this.weather.rain;
    WEATHER_UNIFORMS.wet.value = this.weather.wet;
    this.timeOfDay.overcast = this.weather.rain;
    const fog = LIGHTING.hazeDensity[this.tier.id] * (1 + WEATHER.overcast.fog * this.weather.rain);
    this.haze.set(fog, this.tier.viewDistance);
    this.rain.update(dt, this.camera.position, this.weather.rain, this.tier.id !== 'low');
    this.timeOfDay.update(dt);
    const dir = this.timeOfDay.apply(this.timeTargets);
    SUN_DIR.set(dir[0], dir[1], dir[2]);
    if (LIGHTING.environmentIntensity[this.tier.id] > 0) this.applyEnvironment(this.tier.id);
    // The driven car switches its dipped headlights with the street lamps; a parked car keeps them as left.
    if (this.car && !this.carParked) this.car.headlights = nightLightsOn();
  }

  /** Resizes the sun shadow box (half-width in metres) and rescales the bias with the texel size. */
  private setShadowExtent(half: number): void {
    const cam = this.sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.updateProjectionMatrix();
    this.shadowHalf = half;
    this.applyShadowBias();
  }

  /** Per-tier bias (about 0.4 x the shadow texel); the normal offset grows with the box so it stays ~0.4 texel. */
  private applyShadowBias(): void {
    const t = LIGHTING.shadow[this.tier.id];
    this.sun.shadow.bias = t.bias;
    this.sun.shadow.normalBias = (t.normalBias * this.shadowHalf) / LIGHTING.shadow.halfExtent;
  }

  /**
   * Centres the shadow box ahead of the camera (so it covers what is in view, not the ground behind), picks the
   * large box when flying high, and snaps the centre to shadow texels in light space so shadows don't shimmer.
   */
  private updateShadow(groundY: number): void {
    const sh = LIGHTING.shadow;
    // Off-frames keep the box where it was, so the stale map still lines up; only moving objects lag a frame.
    const every = sh[this.tier.id].refreshEvery;
    if (every > 1 && this.shadowFrame++ % every !== 0) return;
    this.sun.shadow.needsUpdate = true;
    const altitude = this.camera.position.y - groundY;
    const enter = this.shadowHalf === sh.flyHalfExtent ? sh.flyExitAltitude : sh.flyEnterAltitude;
    const half = this.mode === 'fly' && altitude > enter ? sh.flyHalfExtent : sh.halfExtent;
    if (half !== this.shadowHalf) this.setShadowExtent(half);
    const view = this.camera.getWorldDirection(this.tmpDir);
    const flat = Math.hypot(view.x, view.z);
    const lead =
      this.travel || this.photo.active || flat < 1e-3
        ? 0
        : (sh.forwardOffset * half * Math.min(1, flat / sh.forwardFullAt)) / flat;
    const cx = this.focus.x + view.x * lead;
    const cz = this.focus.z + view.z * lead;
    const cy = this.city.coarseHeight(cx, cz);
    const texel = shadowTexel(Math.max(1, this.tier.shadowMapSize), half);
    // Light-space axes: the sun looks along -SUN_DIR; x = up x SUN_DIR, y = SUN_DIR x x.
    this.lightX.set(SUN_DIR.z, 0, -SUN_DIR.x).normalize();
    this.lightY.crossVectors(SUN_DIR, this.lightX);
    const a = cx * this.lightX.x + cy * this.lightX.y + cz * this.lightX.z;
    const b = cx * this.lightY.x + cy * this.lightY.y + cz * this.lightY.z;
    const da = Math.round(a / texel) * texel - a;
    const db = Math.round(b / texel) * texel - b;
    const fx = cx + this.lightX.x * da + this.lightY.x * db;
    const fy = cy + this.lightX.y * da + this.lightY.y * db;
    const fz = cz + this.lightX.z * da + this.lightY.z * db;
    this.sun.target.position.set(fx, fy, fz);
    this.sun.position.set(fx + SUN_DIR.x * SUN_DISTANCE, fy + SUN_DIR.y * SUN_DISTANCE, fz + SUN_DIR.z * SUN_DISTANCE);
  }

  /** Device pixel ratio capped by the tier (higher on a sharp phone), scaled by dynamic resolution. */
  private applyPixelRatio(): void {
    const cap = this.sharpPhone
      ? Math.max(this.tier.maxPixelRatio, SHARP_PHONE_MAX_PIXEL_RATIO)
      : this.tier.maxPixelRatio;
    const ratio = Math.min(window.devicePixelRatio || 1, cap) * this.governor.scale;
    this.renderer.setPixelRatio(Math.max(0.5, ratio));
  }

  private resize(): void {
    const w = this.opts.canvas.clientWidth || window.innerWidth;
    const h = this.opts.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // The cascades are cut from the camera frustum (built on the first render, when `camera` is set).
    if (this.csm?.camera) this.csm.updateFrustums();
    // Browser zoom or a move to a screen with another pixel density.
    this.applyPixelRatio();
    // Resizing clears the canvas; behind a menu (the loop is stopped) draw the held frame again.
    if ((this.paused || this.frozen) && !this.contextLost && gameStore.getState().phase === 'ready') {
      this.drawScene();
    }
  }

  private step(dt: number): void {
    InstanceBatch.beginStep();
    // Front door (title, studio, intro): the city lives on, but the player's story, fights and input wait.
    const front = gameStore.getState().session !== 'playing';
    if (!front) this.progress.addPlayTime(dt);
    // Jobs first: arriving somewhere counts before F can take the player through a door in the same step.
    if (!front) this.stepMission(dt);
    const input = this.driveInput.consume(dt);
    const drive = front ? NO_DRIVE : input;
    this.buttons = front ? NO_BUTTONS : this.footInput.consume();
    if (drive.toggleMode) this.setMode(this.mode === 'fly' ? this.groundMode : 'fly');
    const knockedOut = this.combat.isKnockedOut;
    // Knocked out during a mission: it fails (a retry from the last checkpoint is offered after coming round).
    if (knockedOut && !this.wasKnockedOut && this.missions.current) {
      this.handleMissionEvents(this.missions.fail('down'));
    }
    this.wasKnockedOut = knockedOut;
    const talkingNow = this.missions.dialogue !== null;
    if (talkingNow && !this.wasTalking) this.footInput.releasePointer();
    this.wasTalking = talkingNow;
    // Mouse capture, wheel weapon switch and pause-on-lost-mouse work whenever the player plays on foot (also in a
    // session that started on foot, which never went through setMode).
    this.footInput.enabled = this.mode === 'foot' && !front && !this.creator;
    // The touch Aim toggle doesn't outlive a car ride, a conversation or being knocked out.
    if (virtualControls.aim && (this.mode !== 'foot' || knockedOut || this.missions.dialogue !== null)) {
      virtualControls.aim = false;
    }
    this.stepAutoStart();
    this.doorCooldown = Math.max(0, this.doorCooldown - dt);
    if (drive.interact && !this.travel && !knockedOut) {
      // A conversation right after a car leg: F reads on instead of getting out.
      if (this.mode === 'drive' && this.missions.dialogue) this.handleMissionEvents(this.missions.advanceDialogue());
      else if (this.mode === 'drive') this.exitPending = true;
      else if (this.mode === 'foot' && this.foot.active) this.interactOnFoot();
    }
    if (this.exitPending) {
      const step =
        this.mode === 'drive' && this.car
          ? exitStep(this.car.vehicle.state.speed, drive.throttle, CAR_EXIT.walkOutSpeed)
          : 'cancel';
      if (step !== 'brake') this.exitPending = false;
      // One try: with no room at either door the player stays at the wheel instead of braking forever.
      if (step === 'exit') this.exitCar();
    }
    // Knocked out at the wheel: slumped out of the car.
    if (knockedOut && this.mode === 'drive') this.exitCar();
    if (knockedOut && this.foot.downTime < 0 && this.mode === 'foot') this.foot.downTime = 0;
    if ((this.buttons.crouch || virtualControls.crouch) && this.mode === 'foot' && !this.creator) {
      this.foot.crouched = !this.foot.crouched;
    }
    virtualControls.crouch = false;
    if (this.buttons.toggleView && this.mode === 'foot') {
      this.updateSettings({ view: this.firstPerson ? 'third' : 'first' });
    }
    if (this.mode === 'foot') {
      this.lastIntent = NO_DRIVE;
      // First person and a raised weapon: the body faces where you look. Only the aim button slows you down.
      const faceCamera = !knockedOut && (this.buttons.aim || this.combat.weaponRaised || this.firstPerson);
      const aimSlow = !knockedOut && this.buttons.aim;
      const talking = this.missions.dialogue !== null || this.creator || front;
      const move = talking ? NO_FOOT : { ...this.footMove, jump: this.buttons.jump };
      this.foot.step(dt, move, this.orbit.yaw, faceCamera, aimSlow);
      if (this.foot.landings !== this.landingsSeen) {
        this.landingsSeen = this.foot.landings;
        if (this.foot.lastLandSpeed >= FEEDBACK_FX.land.minSpeed)
          this.combat.fx.impact(this.foot.position, FEEDBACK_FX.land.size);
      }
      // Walked far from the car: park it like when flying (its ground would stream out from under it); back near
      // it once its ground is in again, it is there waiting.
      if (this.car && !this.pendingSpawn) {
        const p = this.car.vehicle.body.translation();
        const f = this.foot.position;
        const d = Math.hypot(p.x - f.x, p.z - f.z);
        if (!this.carParked && d > PARK_DISTANCE_M) this.parkCar();
        else if (this.carParked && d < PARK_DISTANCE_M * 0.8 && this.nearSettled(p.x, p.z, 40)) this.unparkCar();
      }
    } else if (this.mode === 'fly') {
      this.fly.step(dt, this.flyInput.consume(), (x, z) => this.physics.groundHeight(x, z));
      this.lastIntent = NO_DRIVE;
      if (this.car && !this.carParked) {
        const p = this.car.vehicle.body.translation();
        if (Math.hypot(p.x - this.fly.position.x, p.z - this.fly.position.z) > PARK_DISTANCE_M) this.parkCar();
      }
    } else if (this.travel) {
      this.flyInput.consume();
      this.lastIntent = NO_DRIVE;
    } else {
      this.flyInput.consume();
      if (drive.cameraNext) this.chase.cycle();
      this.chase.lookBehind = drive.lookBehind;
      if (drive.reset && this.car) {
        const p = this.car.vehicle.body.translation();
        this.pendingSpawn = { x: p.x, z: p.z };
      }
      // Knocked out at speed: the car brakes until the player can slump out (no more steering it).
      this.lastIntent = knockedOut
        ? KNOCKED_OUT_DRIVE
        : this.exitPending
          ? (this.car?.vehicle.state.reversing ?? false)
            ? EXIT_BRAKE_REVERSING
            : EXIT_BRAKE_DRIVE
          : drive;
    }
    this.trySpawnCar();
    this.trySpawnFoot();
    this.updateLife(dt);
    if (!front) this.stepCombat(dt);
    if (!front) this.stepFeatures(dt);
    const carActive = this.car !== null && !this.carParked;
    if (carActive) this.car?.step(dt, this.mode === 'drive' ? this.lastIntent : PARKED);
    for (const c of this.abandoned) c.step(dt, PARKED);
    if (carActive && this.car) {
      const v = this.car.vehicle;
      const p = v.body.translation();
      const lv = v.body.linvel();
      const [halfWidth, , halfLength] = v.spec.halfExtents;
      this.dressing?.knock({ x: p.x, y: p.y, z: p.z, vx: lv.x, vz: lv.z, halfWidth, halfLength });
    }
    const dressing = this.dressing;
    if (dressing) {
      const f = this.playerPosition();
      this.life.traffic.footprintsNear(f.x, f.z, STREET_DRESSING.clutter.knock.trafficRadius, (car) =>
        dressing.knock(car),
      );
    }
    this.physics.step(dt);
    if (carActive) this.car?.afterPhysics();
    // A crash lasts one physics step: keep the hardest one until a frame plays it (once, at any frame rate).
    if (carActive && this.car && this.mode === 'drive') {
      this.pendingImpact = Math.max(this.pendingImpact, this.car.vehicle.state.impact);
      if (this.car.vehicle.state.impact > CRASH_BUZZ_IMPACT) buzz('crash');
      const hit = this.car.vehicle.state.impact;
      if (hit > this.pendingSparks && sparkCount(hit, true) > 0) {
        const at = this.physics.metalContact(this.car.vehicle.body);
        if (at) {
          this.pendingSparks = hit;
          this.sparkAt.x = at.x;
          this.sparkAt.y = at.y;
          this.sparkAt.z = at.z;
        }
      }
      // G09: a hard crash hurts the driver too, never below the floor in content/vehicleDamage.ts.
      const loss = this.car.takeCrashLoss();
      if (loss > 0) this.combat.takeDamage(this.combat.health - driverHealthAfter(this.combat.health, loss));
    }
    for (const c of this.abandoned) c.afterPhysics();
    this.foot.afterPhysics();
    this.dropFarCars();
  }

  /** Weapons, heat and police: always running (the police chase you in a car too). */
  private stepCombat(dt: number): void {
    const onFoot = this.mode === 'foot' && this.foot.active && !this.travel;
    const car = this.car && !this.carParked ? this.car.vehicle : null;
    const fp = this.foot.position;
    const position = onFoot || !car ? { x: fp.x, y: fp.y, z: fp.z } : car.body.translation();
    const speed = onFoot ? this.foot.horizontalSpeed : car ? Math.abs(car.state.speed) : 0;
    // No shooting or punching mid-conversation (the click that reads on is not a shot).
    const b = onFoot && !this.creator && this.missions.dialogue === null ? this.buttons : NO_BUTTONS;
    const pick = this.wheelPick;
    this.wheelPick = null;
    this.combat.step(
      dt,
      {
        // No shot goes off while choosing on the wheel.
        trigger: b.fire && this.wheel === null,
        aiming: b.aim,
        reload: b.reload,
        slot: b.slot,
        cycle: b.cycle,
        holster: b.holster,
        pick,
      },
      {
        armed: onFoot,
        player: this.foot,
        position,
        speed,
        crouched: onFoot && this.foot.crouched,
        eye: this.eye,
        look: this.aimDir,
        listener: { x: this.camera.position.x, z: this.camera.position.z, yaw: this.chaseYaw() },
      },
    );
  }

  /** The wheel can be open: playing on foot, standing, with no menu, conversation, cutscene or photo over the game. */
  private wheelAllowed(): boolean {
    return (
      this.footInput.enabled &&
      this.foot.active &&
      this.travel === null &&
      !this.paused &&
      !this.combat.isKnockedOut &&
      this.missions.dialogue === null &&
      !this.photo.active &&
      !this.director.active &&
      !this.driveInput.menuOpen()
    );
  }

  private wheelView(selected: number): WeaponWheelView {
    const arsenal = this.combat.arsenal;
    const f = this.foot.position;
    const zone = this.combat.noWeaponsAt(f.x, f.z);
    return {
      slots: WHEEL_WEAPONS.map((id) => {
        const owned = arsenal.owned.includes(id);
        const ammo = arsenal.ammo(id);
        return { id, owned, usable: owned && (id === 'fists' || !zone), mag: ammo.mag, reserve: ammo.reserve };
      }),
      selected,
      current: arsenal.current.id,
      zone,
    };
  }

  /**
   * Weapon wheel (hold Tab / RB / long-press the weapon button): opens on a fresh press, follows the pointer, takes
   * the pointed weapon on release. Runs every frame on real time, so it answers at once even in slow motion.
   */
  private updateWheel(): void {
    const fi = this.footInput;
    const pad = padControls;
    const vc = virtualControls;
    const cancel = fi.takeWheelCancel() || pad.wheelCancel || vc.wheelCancel;
    pad.wheelCancel = false;
    vc.wheelCancel = false;
    const move = fi.takeWheelMove();
    const held = fi.wheelHeld || pad.wheel || vc.wheel;
    const fresh = held && !this.wheelWasHeld;
    this.wheelWasHeld = held;
    const w = this.wheel;
    if (!w) {
      if (fresh && !cancel && this.wheelAllowed()) this.openWheel(fi.wheelHeld ? 'mouse' : pad.wheel ? 'pad' : 'touch');
      return;
    }
    if (!this.wheelAllowed()) {
      this.closeWheel(false, true);
      return;
    }
    const stillHeld = w.source === 'mouse' ? fi.wheelHeld : w.source === 'pad' ? pad.wheel : vc.wheel;
    if (cancel || !stillHeld) {
      this.closeWheel(!cancel, false);
      return;
    }
    const n = WHEEL_WEAPONS.length;
    const dz = WEAPON_WHEEL.deadZone;
    let selected: number;
    if (w.source === 'mouse') {
      const r = WEAPON_WHEEL.pointerRadiusPx;
      w.at = accumulatePointer(w.at, move.x, move.y, r);
      selected = wheelSegment(w.at.x / r, w.at.y / r, n, dz);
    } else if (w.source === 'pad') {
      // A stick springs back to the centre when let go: the last weapon pointed at stays chosen (B cancels).
      const s = wheelSegment(pad.wheelX, pad.wheelY, n, dz);
      selected = s < 0 ? w.selected : s;
    } else {
      selected = wheelSegment(vc.wheelX, vc.wheelY, n, dz);
    }
    if (selected === w.selected) return;
    w.selected = selected;
    gameStore.setState({ weaponWheel: this.wheelView(selected) });
  }

  private openWheel(source: 'mouse' | 'pad' | 'touch'): void {
    this.wheel = { source, selected: -1, at: { x: 0, y: 0 } };
    this.footInput.wheelOpen = true;
    this.loop.timeScale.set(WEAPON_WHEEL.slowScale);
    gameStore.setState({ weaponWheel: this.wheelView(-1) });
  }

  /**
   * Closes the wheel; `take` hands the pointed weapon to combat (if it can be taken here). `snap` drops slow motion
   * at once (pause, knockout, cutscene) instead of easing back.
   */
  private closeWheel(take: boolean, snap: boolean): void {
    if (snap) this.loop.timeScale.reset();
    else this.loop.timeScale.set(1);
    const w = this.wheel;
    if (!w) return;
    const slot = this.wheelView(w.selected).slots[w.selected];
    if (take && slot?.usable) this.wheelPick = slot.id;
    this.wheel = null;
    this.footInput.wheelOpen = false;
    gameStore.setState({ weaponWheel: null });
  }

  /**
   * Aiming feel: look speed follows the zoom (the same hand movement covers the same part of the picture), touch
   * looks slower still and gets a soft pull toward hostiles (police, rival crews) near the crosshair. Returns the
   * look-speed factor and applies the pull to the orbit camera.
   */
  private aimLook(dt: number): number {
    const t = AIM_TUNING;
    let k = t.zoomScaledLook ? this.camera.fov / ORBIT_TUNING.free.fov : 1;
    if (!this.coarsePointer) return k;
    k *= t.touchAimLook;
    const targets = this.assistTargets;
    const y = this.foot.position.y + t.assistAimHeight;
    let n = 0;
    // Officers are hostile only while the player is wanted.
    if (this.combat.heat.level > 0) {
      this.combat.police.positions(this.policeSpots);
      n = this.pushTargets(this.policeSpots, y, n);
    }
    n = this.pushTargets(liveBlips.enemies, y, n);
    targets.length = n;
    const r = aimAssist(this.camera.position, this.orbit.yaw, this.orbit.pitch, targets, dt, t.assist, this.assist);
    if (r.target >= 0) this.orbit.look(r.dYaw, r.dPitch);
    return k * r.lookScale;
  }

  /** Copies (x, z) spots into the reused assist target list from index `n`; returns the new count. */
  private pushTargets(list: ReadonlyArray<{ x: number; z: number }>, y: number, n: number): number {
    const targets = this.assistTargets;
    for (const p of list) {
      const slot = targets[n] ?? { x: 0, y: 0, z: 0 };
      slot.x = p.x;
      slot.y = y;
      slot.z = p.z;
      targets[n++] = slot;
    }
    return n;
  }

  /** Stats, milestones and the other open-world features (ADR-036). Reuses one world object. */
  private stepFeatures(dt: number): void {
    const w = this.featureWorld;
    const car = this.mode === 'drive' && this.car !== null && !this.carParked ? this.car.vehicle : null;
    const at = car ? car.body.translation() : this.foot.position;
    w.mode = this.mode;
    w.x = at.x;
    w.y = at.y;
    w.z = at.z;
    w.carSpeed = car ? Math.abs(car.state.speed) : 0;
    w.heat = this.combat.heat.level;
    w.escapes = this.combat.escapes;
    w.knockedOut = this.combat.isKnockedOut;
    w.travelling = this.travel !== null;
    w.missionActive = this.missions.current !== null;
    w.indoors = this.mode === 'foot' && this.interiors.inside(at.x, at.y, at.z) !== null;
    w.hour = this.timeOfDay.hour;
    w.speed = livePose.speed;
    w.yaw = livePose.heading;
    w.gaitPhase = this.mode === 'foot' ? this.foot.gaitPhase : Number.NaN;
    this.features.step(dt, w);
  }

  /** Arms: guns raised one- or two-handed; fists jab when punching and hold a guard while aiming. */
  private armPose(weapon: WeaponId | null, aiming: boolean, raised: boolean): 'none' | 'oneHand' | 'twoHands' {
    if (!weapon) return 'none';
    if (weapon === 'fists') return this.combat.punching ? 'oneHand' : aiming ? 'twoHands' : 'none';
    if (!raised) return 'none';
    return weapon === 'pistol' ? 'oneHand' : 'twoHands';
  }

  /** Job progress: reaching places, timers, getting into a car, fights, losing the police; retry offers expire. */
  private stepMission(dt: number): void {
    if ((!this.missions.current && !this.missions.retryOffer) || this.travel) return;
    const inCar = this.mode === 'drive' && this.car !== null && !this.carParked;
    const p = this.playerPosition();
    const events = this.missions.update(dt, {
      x: p.x,
      y: p.y,
      z: p.z,
      inCar,
      heat: this.combat.heat.level,
      crewAlive: this.combat.crews.alive,
      resolve: (t) => this.resolveTarget(t),
    });
    if (events.length) this.handleMissionEvents(events);
    else this.syncCheckpoint();
  }

  /** Starts a pending auto-start chapter once nothing else is going on. */
  private stepAutoStart(): void {
    const p = this.pendingAutoStart;
    if (!p) return;
    if (performance.now() < p.at || this.missions.current || this.travel || this.creator || this.combat.isKnockedOut)
      return;
    if (gameStore.getState().session !== 'playing') return;
    this.pendingAutoStart = null;
    if (this.storyOn) this.handleMissionEvents(this.missions.start(p.id));
  }

  /** Abandoned cars far behind are removed. */
  private dropFarCars(): void {
    for (let i = this.abandoned.length - 1; i >= 0; i--) {
      const c = this.abandoned[i] as PlayerCar;
      const p = c.vehicle.body.translation();
      if (Math.hypot(p.x - livePose.x, p.z - livePose.z) > ABANDONED_DISTANCE_M) {
        c.dispose(this.scene);
        this.abandoned.splice(i, 1);
      }
    }
  }

  /** Pedestrians, animals and traffic around the focus point; the player's car is a threat they avoid. */
  private updateLife(dt: number): void {
    let player: PlayerPresence | null = null;
    let person: PersonThreat | null = null;
    if (this.mode === 'foot' && this.foot.active) {
      const p = this.foot.position;
      person = this.lifePerson;
      // Real velocity from the position delta; a teleport (or the first step on foot) reads as standing still.
      const vx = this.lifePersonValid && dt > 1e-6 ? (p.x - this.lifePersonX) / dt : 0;
      const vz = this.lifePersonValid && dt > 1e-6 ? (p.z - this.lifePersonZ) / dt : 0;
      const jump = vx * vx + vz * vz > MAX_PERSON_SPEED * MAX_PERSON_SPEED;
      person.x = p.x;
      person.z = p.z;
      person.vx = jump ? 0 : vx;
      person.vz = jump ? 0 : vz;
      person.armed = this.combat.weaponRaised && !this.combat.arsenal.current.melee;
      this.lifePersonX = p.x;
      this.lifePersonZ = p.z;
      this.lifePersonValid = true;
      player = { x: p.x, z: p.z, vx: 0, vz: 0, yaw: this.foot.yaw, halfLength: FOOT_HALF, halfWidth: FOOT_HALF };
    } else if (this.car && !this.carParked) {
      const body = this.car.vehicle.body;
      const p = body.translation();
      const v = body.linvel();
      const forward = this.tmpDir.set(0, 0, -1).applyQuaternion(this.car.renderQuat);
      const half = this.car.cls.spec.halfExtents;
      player = {
        x: p.x,
        z: p.z,
        vx: v.x,
        vz: v.z,
        yaw: Math.atan2(-forward.x, -forward.z),
        halfLength: half[2],
        halfWidth: half[0],
      };
    }
    if (!person) this.lifePersonValid = false;
    // Cars standing in the street that traffic must stop for (not bulldoze): the player's own car while they are
    // out of it, and the cars left behind after a carjack.
    const traffic = this.life.traffic;
    traffic.clearObstacles();
    if (this.mode !== 'drive' && this.car && !this.carParked) this.addCarObstacle(this.car);
    for (const c of this.abandoned) this.addCarObstacle(c);
    const hour = this.timeOfDay.hour;
    this.cityEvents.update(dt, hour, this.focus.x, this.focus.z);
    this.camera.getWorldDirection(this.viewDir);
    const flat = Math.hypot(this.viewDir.x, this.viewDir.z);
    // Looking straight up or down has no horizontal view axis: nothing is recycled then.
    const view = flat > 0.2 ? { dx: this.viewDir.x / flat, dz: this.viewDir.z / flat } : null;
    this.life.update(dt, this.focus.x, this.focus.z, player, person, hour, this.cityEvents.boost, view);
  }

  private addCarObstacle(car: PlayerCar): void {
    const p = car.vehicle.body.translation();
    const forward = this.tmpDir.set(0, 0, -1).applyQuaternion(car.renderQuat);
    const half = car.cls.spec.halfExtents;
    this.life.traffic.addObstacle(p.x, p.z, Math.atan2(-forward.x, -forward.z), half[2], half[0]);
  }

  /** Population counts (debug panel / e2e). */
  get lifeStats(): { peds: number; animals: number; cars: number } {
    return this.life.stats;
  }

  private render(alpha: number, frameDt: number, realDt: number): void {
    if (this.photo.active && gameStore.getState().session !== 'playing') this.exitPhoto();
    // Every frame, on real time: in slow motion fixed steps come only a few times a second.
    this.updateWheel();
    InstanceBatch.interpolateAll(alpha);
    this.life.plates.update();
    const dt = Math.min(0.1, frameDt);
    // Photo mode holds the world, sparks included.
    if (!this.photo.active) this.sparks?.update(dt);
    const driving = this.mode === 'drive' && this.car !== null && !this.carParked;
    const walking = this.mode === 'foot' && this.foot.active && !this.travel;
    if (this.car && !this.carParked) {
      this.car.render(alpha, this.lastIntent.brake > 0.1 && this.car.vehicle.state.speed > 0.5, dt);
    }
    for (const c of this.abandoned) c.render(alpha, false, dt);
    PlayerCar.updateFx(this.scene, dt);
    const zone = this.combat.noWeaponsAt(this.foot.position.x, this.foot.position.z);
    const aiming = walking && !this.combat.isKnockedOut && !zone && this.buttons.aim;
    if (walking) {
      // Look and move are sampled every frame (smooth mouse look at any refresh rate).
      const f = this.flyInput.consume();
      if (this.creator) {
        // Portrait: the camera stays in front of the character; dragging turns around them.
        this.creatorTurn += f.yawDelta;
        this.orbit.yaw = this.foot.yaw + Math.PI + this.creatorTurn;
        this.orbit.pitch = -0.08;
      } else {
        // While the wheel is open the mouse / stick points at a weapon instead of turning the camera.
        const look = this.wheel ? 0 : aiming ? this.aimLook(dt) : 1;
        this.orbit.look(f.yawDelta * look, f.pitchDelta * look);
        this.lookIdle = f.yawDelta !== 0 || f.pitchDelta !== 0 || aiming || f.forward <= 0 ? 0 : this.lookIdle + dt;
        if (this.autoCentre) this.orbit.yaw = autoCentreYaw(this.orbit.yaw, this.foot.yaw, this.lookIdle, dt);
        if (this.combat.kick !== 0) {
          this.orbit.addRecoil((this.combat.kick * Math.PI) / 180);
          this.foot.kick(this.combat.kick);
        }
      }
      this.combat.kick = 0;
      // Alt walks: the stick-style magnitude that brings the jog down to walking pace.
      const pace = f.walk ? PLAYER_BALANCE.walkSpeed / PLAYER_BALANCE.runSpeed : 1;
      this.footMove = {
        forward: f.forward * pace,
        right: f.right * pace,
        sprint: f.boost || virtualControls.sprint || padControls.sprint,
        jump: false,
      };
      const raised = aiming || this.combat.weaponRaised;
      const fp = this.firstPerson && !this.combat.isKnockedOut && !this.creator && !this.photo.active;
      this.foot.interpolate(alpha);
      const exclude = this.foot.character.body;
      this.orbit.update(
        dt,
        this.foot.renderFeet,
        aiming,
        (from, dir, max) => this.cameraRay(from, dir, max, exclude),
        fp,
        this.interiors.inside(this.foot.renderFeet.x, this.foot.renderFeet.y, this.foot.renderFeet.z) !== null,
        this.foot.crouched,
      );
      this.camera.updateMatrixWorld();
      this.foot.hiddenByCamera = this.orbit.playerHidden && !this.photo.active;
      // A greeting wave borrows the one-hand pose with nothing in hand (fists there would jab).
      this.waveLeft = Math.max(0, this.waveLeft - dt);
      const waving = this.waveLeft > 0 && !aiming;
      const weapon = zone || waving ? null : this.combat.arsenal.current.id;
      this.foot.render(
        dt,
        weapon,
        waving ? 'oneHand' : this.armPose(weapon, aiming, raised),
        fp ? this.camera : null,
        this.orbit.viewPitch,
        this.orbit.yaw,
        aiming,
      );
      this.orbit.direction(this.aimDir);
      this.eye.copy(this.camera.position);
      this.focus.set(this.foot.renderFeet.x, 0, this.foot.renderFeet.z);
      this.audio.updateIdle();
    } else {
      this.footMove = NO_FOOT;
      this.foot.interpolate(alpha);
      this.foot.render(dt, null, 'none');
    }
    this.combat.render(dt);
    this.features.render(dt, livePose.x, livePose.z);
    const fp0 = this.foot.position;
    this.interiors.update(dt, fp0.x, fp0.y, fp0.z, this.timeOfDay.hour);
    const target = this.missions.current ? this.objectiveTarget() : null;
    const companionId = this.missions.companion;
    const fr = this.foot.renderFeet;
    const companion =
      companionId && this.mode === 'foot' && this.foot.active ? { id: companionId, x: fr.x, y: fr.y, z: fr.z } : null;
    this.givers.setStages(this.missions.staging);
    this.missionProps.update(this.missions.props);
    this.givers.update(dt, livePose.x, this.playerPosition().y, livePose.z, this.giverWork(), target, companion);
    this.combat.crews.positions(liveBlips.enemies);
    if (driving && this.car) {
      const v = this.car.vehicle.body.linvel();
      this.focus.set(this.car.renderPos.x + v.x * 1.5, 0, this.car.renderPos.z + v.z * 1.5);
      const exclude = this.car.vehicle.body;
      this.chase.bodyScale = this.car.cls.body.length / SEDAN_LENGTH_M;
      this.chase.update(dt, this.car.renderPos, this.car.renderQuat, this.car.vehicle.state.speed, (from, dir, max) =>
        this.cameraRay(from, dir, max, exclude),
      );
      // Photo mode and the shops hold the world: the car's last sounds (a skid, the horn) must not loop under them.
      if (this.photo.active) this.audio.updateIdle();
      else {
        const t = this.car.vehicle.state;
        const spec = this.car.cls.spec;
        this.audio.updateDriving(t, this.lastIntent.horn, spec.idleRpm, spec.redlineRpm, this.pendingImpact);
      }
      const dust = crashDustSize(this.pendingImpact);
      if (dust > 0 && !this.photo.active) this.combat.fx.impact(this.car.renderPos, dust);
      if (this.pendingSparks > 0 && !this.photo.active) {
        if (this.tier.id !== 'low') {
          this.sparks ??= new Sparks(this.scene);
          const a = this.sparkAt;
          this.sparks.burst(a.x, a.y, a.z, sparkCount(this.pendingSparks, true), this.pendingSparks);
        }
        this.audio.scrape(this.pendingSparks);
      }
      this.pendingImpact = 0;
      this.pendingSparks = 0;
    } else if (!walking) {
      this.fly.apply(alpha);
      this.focus.set(this.fly.position.x, 0, this.fly.position.z);
      this.audio.updateIdle();
    }
    if (this.travel) this.focus.set(this.travel.x, 0, this.travel.z);
    // Cinematics run on wall-clock time (up to half a second per frame), so a slow device doesn't stretch them.
    this.directCamera(Math.min(0.5, realDt));
    this.updateLivePose(driving, walking);
    if (gameStore.getState().aiming !== aiming) gameStore.setState({ aiming });
    const ground = this.city.coarseHeight(this.camera.position.x, this.camera.position.z);
    this.audio.updateAmbience(
      this.camera.position.x,
      this.camera.position.z,
      this.camera.position.y - ground,
      this.timeOfDay.hour,
    );
    this.audio.siren(livePursuit.nearest);
    for (const b of this.balls) {
      const t = b.body.translation();
      b.mesh.position.set(t.x, t.y, t.z);
    }
    this.stepTimeOfDay(dt);
    this.updateShadow(ground);
    // Stream in the background while playing; catch up fast behind the loading screen or the travel fade, or when
    // the ground right around the player is missing (a teleport), since holes are worse than a slower frame.
    // Released on the ring alone: a car spawn still pending (`chunksSettled` waits on it) can wait on ground near its
    // own target that this teleport has just streamed out, and the view would stay frozen.
    if (this.spotHold && this.ringLoaded()) {
      this.spotHold = false;
      this.governor.reset();
      this.junctions?.prime(this.focus.x, this.focus.z, this.tier.chunkRadius);
    }
    const covered = this.isCovered();
    const urgent =
      this.travel !== null ||
      gameStore.getState().phase !== 'ready' ||
      !this.nearSettled(this.focus.x, this.focus.z, URGENT_RADIUS_M);
    // While the start shaders compile, the blocks past the spawn area wait (they would slow the compile and add their
    // uploads to the first frame); they come in once play starts.
    const compiling = this.precompileStarted && gameStore.getState().phase === 'loading';
    this.city.chunks.budgetMs = compiling
      ? STREAM_BUDGET_MS
      : covered
        ? COVERED_STREAM_BUDGET_MS
        : urgent
          ? URGENT_STREAM_BUDGET_MS
          : STREAM_BUDGET_MS;
    // One new chunk per drawn frame spreads first-draw GPU uploads; uncapped when nothing is drawn or ground is missing.
    this.city.chunks.attachLimit = compiling ? 0 : covered || urgent ? Infinity : STREAMING.attachPerFrame;
    // Far tiles are 1 km of geometry each: until the spawn ring is in they only delay the blocks the player stands on.
    this.city.lodHold = gameStore.getState().phase === 'loading';
    this.city.landmarks.holdFull = gameStore.getState().phase === 'loading';
    const view = this.camera.getWorldDirection(this.tmpDir);
    this.city.update(
      this.focus.x,
      this.focus.z,
      this.tier.chunkRadius,
      this.tier.lodRadius,
      view,
      this.tier.lodCoarseFrom,
    );
    this.camera.updateMatrixWorld();
    this.landmarkView.setFromProjectionMatrix(
      this.tmpViewProj.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse),
    );
    this.city.landmarks.update(this.camera.position, this.landmarkView);
    this.colliders.update(dt, this.focus.x, this.focus.z);
    this.dressing?.update(dt, this.focus.x, this.focus.z, this.tier);
    this.junctions?.update(dt, this.focus.x, this.focus.z, this.tier.chunkRadius);
    this.lamps?.update(dt, this.focus.x, this.focus.z);
    if (!covered) {
      this.drawScene();
      this.frameStats.push(realDt);
      if (this.freezeOnSpot) {
        this.freezeOnSpot = false;
        this.frozen = true;
        this.renderer.setAnimationLoop(null);
        this.loop.stop();
      }
    } else if (this.warmUp) {
      this.warmFrame(this.warmUp);
    }
    this.updateTravel();
    this.govern(realDt);
    this.publish();
  }

  /**
   * Nobody can see the scene: the loading screen is up, the fast-travel cover is waiting for its destination, or a
   * probe teleport is waiting for its ring. Drawing is skipped and chunks build with a bigger budget.
   */
  private isCovered(): boolean {
    return (
      gameStore.getState().phase !== 'ready' || this.spotHold || (this.travel !== null && this.travel.settled === 0)
    );
  }

  /** The shadow cameras of the far cascades only see big casters (built with the cascades on the first render). */
  private limitFarCascades(): void {
    const lights = this.csm?.lights;
    if (!lights) return;
    for (let i = LIGHTING.shadow.bigCastersFromCascade; i < lights.length; i++) {
      const camera = lights[i]?.shadow?.camera;
      if (camera) camera.layers.mask = 1 << BIG_CASTER_LAYER;
    }
  }

  private drawScene(): void {
    const draw0 = performance.now();
    this.limitFarCascades();
    this.photo.begin();
    this.postfx.render();
    this.photo.end();
    this.drawSeconds = (performance.now() - draw0) / 1000;
    this.drawnFrames++;
  }

  /**
   * The player's own realistic model (~0.5 MB) loads first and play waits for it, so the body never pops from
   * procedural to realistic. A failure keeps the procedural body.
   */
  private async loadPlayerModel(): Promise<void> {
    if (!this.opts.realisticHumans) return;
    try {
      const models = await loadRealisticModels(this.renderer, this.castSplit.player);
      if (this.contextLost) return;
      this.playerModels = models;
      // Past the loading screen (a slow link beat the cap): swap behind the same black flash a door uses, not in view.
      if (gameStore.getState().phase !== 'loading' && this.foot.active)
        gameStore.setState({ blink: gameStore.getState().blink + 1 });
      this.foot.useRealistic(models);
      // Arrived after the cast was added (slow link): the crowd gets the player's model now.
      if (this.castAdded) this.life.addRealistic(models);
    } catch (err) {
      console.error('player character failed to load; using the procedural one', err);
    }
  }

  /** Waits for the player's model, but never longer than `playerModelWaitMs`: a slow link must not block play. */
  private async playerModelWait(): Promise<void> {
    let timer = 0;
    const cap = new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, STREAMING.playerModelWaitMs);
    });
    await Promise.race([this.playerModelReady, cap]);
    window.clearTimeout(timer);
  }

  /** Resolves once the loading screen is gone (immediately if it already is). */
  private loadingScreenGone(): Promise<void> {
    return new Promise((resolve) => {
      if (gameStore.getState().phase !== 'loading') return resolve();
      const off = gameStore.subscribe((s) => {
        if (s.phase === 'loading') return;
        off();
        resolve();
      });
    });
  }

  /**
   * The other nine models (4 MB) join once play has started the ring's work, so they never compete with the spawn
   * blocks for the connection; the crowd starts procedural. A failure keeps the procedural cast.
   */
  private async streamRealisticCast(): Promise<void> {
    if (!this.opts.realisticHumans) return;
    try {
      await this.playerModelWait();
      await this.loadingScreenGone();
      const models = await loadRealisticModels(this.renderer, this.castSplit.rest);
      if (this.contextLost) return;
      this.life.addRealistic([...this.playerModels, ...models]);
      this.castAdded = true;
      this.foot.useRealistic(models);
    } catch (err) {
      console.error('realistic characters failed to load; using the procedural ones', err);
    }
  }

  /**
   * Behind the loading screen: draws the start view with every program it needs (scene, shadow maps, post quads)
   * building at once on the driver's threads; objects still building are skipped, so no frame blocks. Play starts on
   * the first frame that started no new build once all have finished, the surface textures are in and the player's own
   * model is (up to `playerModelWaitMs`, so the body never pops). The landmarks' full models do not hold it: they swap
   * in as they arrive. A parked car is shown for these frames so its programs build too. A build that never settles
   * gives up after `PRECOMPILE_TIMEOUT_MS`, so loading always ends.
   */
  private warmFrame(warm: { readonly t0: number; playerModel: boolean }): void {
    const before = this.builds.started;
    const car = this.car;
    const showCar = car !== null && !car.visual.root.visible;
    if (car && showCar) car.visual.root.visible = true;
    try {
      this.drawScene();
    } catch (err) {
      console.warn('warm-up frame failed', err);
    } finally {
      if (car && showCar && this.car === car) car.visual.root.visible = !this.carParked;
    }
    const waited = performance.now() - warm.t0;
    const player = warm.playerModel || waited > STREAMING.playerModelWaitMs;
    // A returning player's saved spot loads behind the loading screen (Continue's fast travel, started while loading).
    const settled =
      this.builds.started === before &&
      this.builds.building === 0 &&
      this.surfacesSettled &&
      player &&
      this.travel === null;
    const late = waited > PRECOMPILE_TIMEOUT_MS;
    if (!settled && !late) return;
    if (!settled) console.warn('start programs still building; play starts and they appear when ready');
    this.warmUp = null;
    performance.mark('boot:compileEnd');
    if (gameStore.getState().phase === 'loading') gameStore.setState({ phase: 'ready' });
    this.governor.reset();
  }

  /** Minimap pose: the view yaw (the minimap turns with the camera) and the player's own heading. */
  private updateLivePose(driving: boolean, walking: boolean): void {
    const yaw = this.chaseYaw();
    livePose.yaw = yaw;
    if (walking) {
      livePose.x = this.foot.renderFeet.x;
      livePose.z = this.foot.renderFeet.z;
      livePose.heading = this.foot.yaw;
      livePose.speed = this.foot.horizontalSpeed;
    } else if (driving && this.car) {
      this.tmpDir.set(0, 0, -1).applyQuaternion(this.car.renderQuat);
      livePose.x = this.car.renderPos.x;
      livePose.z = this.car.renderPos.z;
      livePose.heading = Math.atan2(-this.tmpDir.x, -this.tmpDir.z);
      livePose.speed = Math.abs(this.car.vehicle.state.speed);
    } else {
      livePose.x = this.camera.position.x;
      livePose.z = this.camera.position.z;
      livePose.heading = yaw;
      livePose.speed = 0;
    }
    livePose.valid = true;
  }

  /** Fast travel: wait for the destination ring (and the car), let a few frames settle, then fade back in. */
  private updateTravel(): void {
    const t = this.travel;
    if (!t) return;
    const want = this.city.chunks.wanted(t.x, t.z, TRAVEL_RADIUS);
    const loaded = want.filter((k) => this.city.chunks.isLoaded(k)).length;
    const ready = loaded === want.length && this.pendingSpawn === null && this.pendingFoot === null;
    if (ready) {
      // Building walls right away (normally they trickle in one chunk per 0.15 s).
      if (t.settled === 0) {
        this.colliders.prime(t.x, t.z);
        this.dressing?.prime(t.x, t.z);
        this.junctions?.prime(t.x, t.z, TRAVEL_RADIUS);
      }
      t.settled++;
    }
    const progress = want.length ? loaded / want.length : 1;
    if (ready && t.settled >= TRAVEL_SETTLE_FRAMES && performance.now() - t.t0 >= TRAVEL_MIN_MS) {
      this.travel = null;
      this.governor.reset();
      gameStore.setState({ travel: 'idle', travelProgress: 1 });
    } else if (Math.abs(progress - gameStore.getState().travelProgress) > 0.01) {
      gameStore.setState({ travelProgress: progress });
    }
  }

  /**
   * Dynamic resolution, then a lower tier if even the minimum scale can't hold 50 FPS (replaces the one-shot
   * probe). Skipped when the tier is forced (`?tier=`), while loading and while fast travelling.
   */
  private govern(frameDt: number): void {
    if (
      this.opts.forcedTier ||
      this.qualityLocked ||
      this.resolutionLocked ||
      this.travel ||
      this.spotHold ||
      gameStore.getState().phase !== 'ready'
    ) {
      return;
    }
    const decision = this.governor.push(frameDt, this.cpuSeconds);
    if (decision === 'scale') {
      this.applyPixelRatio();
    } else if (decision === 'tierDown') {
      const next = tierAfterProbe(this.tier.id, 0);
      if (next === this.tier.id) return;
      this.governor.reset(0.85);
      this.applyTier(next);
      if (!this.tierDropNoticed) {
        this.tierDropNoticed = true;
        this.toast('qualityDown', `tier.${next}`, 0, 0, 0);
      }
    }
  }

  private publish(): void {
    const now = performance.now();
    if (now - this.lastPublish < 100) return;
    this.lastPublish = now;
    const s = this.city.chunks.stats;
    const geo = this.city.projection.toGeo(this.camera.position.x, this.camera.position.z);
    const info = this.renderer.info.render;
    const phase = gameStore.getState().phase;
    const car = this.car?.vehicle.state;
    const waypoint = gameStore.getState().waypoint;
    if (waypoint && !this.travel && Math.hypot(waypoint.x - livePose.x, waypoint.z - livePose.z) < WAYPOINT_REACHED_M) {
      gameStore.setState({ waypoint: null });
    }
    // Play starts on the blocks around the spawn; the rest of the ring and the far city stream in while playing.
    const ring = phase === 'loading' ? this.startRing(Math.min(this.tier.chunkRadius, STREAMING.startRadiusM)) : null;
    const settled = ring !== null && ring.loaded === ring.needed && this.pendingSpawn === null;
    if (settled && !this.precompileStarted) {
      this.precompileStarted = true;
      performance.mark('boot:ringSettled');
      this.castSplit = splitCast((this.character ?? DEFAULT_CHARACTER).outfit);
      this.playerModelReady = this.loadPlayerModel();
      const warm = { t0: performance.now(), playerModel: false };
      void this.playerModelReady.then(() => {
        warm.playerModel = true;
        performance.mark('boot:playerModel');
      });
      this.warmUp = warm;
      void this.streamRealisticCast();
    }
    gameStore.setState({
      phase,
      ...(ring ? { startNeeded: ring.needed, startLoaded: ring.loaded } : {}),
      combat: this.combat.hud(this.buttons.aim, this.foot.moving),
      prompt: this.promptNow(),
      promptKey: this.promptKey,
      level: this.progress.level,
      xpProgress: levelProgress(this.progress.xp),
      xpTotal: this.progress.xp,
      ...this.missionMapState(),
      hitsDealt: this.combat.hitsDealt,
      hitsTaken: this.combat.hitsTaken,
      damageBearing: this.combat.damageFromYaw - this.chaseYaw(),
      fps: Math.round(this.frameStats.fps),
      renderScale: this.governor.scale,
      drawCalls: info.drawCalls,
      triangles: info.triangles,
      chunksLoaded: s.loaded,
      chunksPending: s.pending,
      lat: geo.lat,
      lon: geo.lon,
      altitude: this.city.manifest.origin.elevation + this.camera.position.y,
      physicsBodies: this.physics.bodyCount,
      speedKmh: car ? Math.abs(car.speed) * 3.6 : 0,
      gear: car ? car.gear : 0,
    });
  }

  private objectiveTarget(): { x: number; y: number; z: number } | null {
    return this.missions.objective(this.markerWorld())?.target ?? null;
  }

  /** Target lookup for markers: never null for a place that just isn't streamed in yet. */
  private markerWorld(): {
    resolve: (t: Target) => { x: number; y: number; z: number } | null;
    crewAlive: number;
  } {
    return { resolve: (t: Target) => this.locateTarget(t), crewAlive: this.combat.crews.alive };
  }

  /**
   * Objective, its target and the job givers for the HUD, map and minimap. Between story chapters the objective is
   * the story's next step ("Next: talk to Kak Azad") with a marker on that giver.
   */
  private missionMapState(): MissionMapState {
    const mission = this.missions.current;
    const obj = mission ? this.missions.objective(this.markerWorld()) : null;
    const work = this.giverWork();
    const offer = this.missions.retryOffer;
    // Offered once the player has come round (the knocked-out screen comes first).
    const retry =
      offer && !this.combat.isKnockedOut
        ? { titleKey: offer.mission.titleKey, timeLeft: Math.ceil(offer.timeLeft) }
        : null;
    let objective: HudObjective | null = null;
    let target: MapPoint | null = obj?.target ? { x: obj.target.x, z: obj.target.z } : null;
    if (mission && obj) {
      objective = {
        titleKey: mission.titleKey,
        textKey: obj.textKey,
        timeLeft: obj.timeLeft,
        carryKey: obj.carryKey,
        enemiesLeft: obj.enemiesLeft,
        heatGoal: obj.heatGoal,
        chapter: mission.chapter ?? null,
        whoKey: null,
        carHint: obj.carHint,
      };
    } else if (
      !mission &&
      !offer &&
      this.storyOn &&
      this.mode !== 'fly' &&
      gameStore.getState().session === 'playing'
    ) {
      const next = this.missions.nextChapter();
      const giver = next ? giverById(next.giver) : undefined;
      if (next && giver) {
        const at = this.locateTarget(giver.at);
        target = at ? { x: at.x, z: at.z } : null;
        objective = {
          titleKey: next.titleKey,
          textKey: 'story.next',
          timeLeft: null,
          carryKey: null,
          enemiesLeft: null,
          heatGoal: false,
          chapter: next.chapter ?? null,
          whoKey: giver.nameKey,
          carHint: false,
        };
      }
    }
    // Keep the previous objects while nothing changed, so HUD and map selectors don't re-render at 10 Hz.
    const last = this.lastMapState;
    const blips = mission ? [] : this.givers.positions().filter((g) => work.has(g.id));
    this.lastMapState = {
      missionTarget: sameJson(last.missionTarget, target) ? last.missionTarget : target,
      giverBlips: sameJson(last.giverBlips, blips) ? last.giverBlips : blips,
      objective: sameJson(last.objective, objective) ? last.objective : objective,
      retry: sameJson(last.retry, retry) ? last.retry : retry,
      flyBlock: flyBlockFor(mission !== null, this.combat.heat.level),
      missionActive: mission !== null,
      storyMission: mission?.chapter !== undefined,
    };
    return this.lastMapState;
  }

  /** What F would do right now (shown as an on-screen prompt). */
  private promptNow(): Prompt | null {
    if (this.mode === 'drive' && this.exitPending && !this.travel) return 'stopping';
    if (this.travel || this.combat.isKnockedOut || this.mode !== 'foot' || !this.foot.active) return null;
    if (this.missions.dialogue) return null;
    const f = this.foot.position;
    const giver = this.givers.near(f.x, f.y, f.z, MISSION_REACH.talk);
    if (giver && this.storyOn && this.missions.offer(giver.id, this.progress.level)) return 'talk';
    const door = this.doorCooldown > 0 ? null : this.interiors.doorNear(f.x, f.y, f.z);
    if (door) return door.kind === 'enter' ? 'door' : 'exitDoor';
    const locked = this.interiors.lockedDoorAt(f.x, f.y, f.z);
    // Museums open at 09:00 like shops (interiors.test.ts checks), so they share the shop's "closed" time.
    if (locked) return locked.hours === 'shop' || locked.hours === 'museum' ? 'shopClosed' : 'doorClosed';
    if (this.modulePrompt(true)) return 'feature';
    const reach = PLAYER_BALANCE.enterDistance + 1.4;
    if (this.ownCarInReach(f, reach)) return 'enter';
    if (this.life.traffic.carNear(f.x, f.z, reach)) return 'carjack';
    if (this.modulePrompt(false)) return 'feature';
    return this.missions.retryOffer ? 'retry' : null;
  }

  /** A feature module's F prompt for one slot (ahead of the car or after it); its key goes to the HUD. */
  private modulePrompt(beforeCar: boolean): FeaturePrompt | null {
    const p = this.features.prompt(this.featureWorld, beforeCar);
    this.promptKey = p?.labelKey ?? null;
    return p;
  }

  private buildDebugPanel(): void {
    const gui = createDebugPanel('Debug');
    const params = {
      tier: this.tier.id,
      renderer: this.backend,
      spot: DEFAULT_SPOT,
      speed: this.fly.speed,
      wireframe: false,
      drive: () => this.setMode('drive'),
      dropBall: () => this.dropBall(),
      forceWebGL2: () => {
        const u = new URL(location.href);
        u.searchParams.set('renderer', this.backend === 'webgpu' ? 'webgl2' : 'webgpu');
        location.href = u.toString();
      },
    };
    gui.add(params, 'renderer').disable();
    gui.add(params, 'forceWebGL2').name('switch backend');
    gui.add(params, 'tier', Object.keys(TIERS)).onChange((v: TierId) => this.applyTier(v));
    gui
      .add(
        params,
        'spot',
        PHOTO_SPOTS.map((s) => s.id),
      )
      .onChange((v: string) => this.goToSpot(v));
    gui.add(params, 'speed', 5, 400).onChange((v: number) => (this.fly.speed = v));
    gui.add(params, 'wireframe').onChange((v: boolean) => this.city.setWireframe(v));
    gui.add(params, 'drive').name('drive');
    gui.add(params, 'dropBall').name('drop physics ball');
  }
}
