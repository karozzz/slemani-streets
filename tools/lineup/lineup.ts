/**
 * Dev tool: every pedestrian outfit, the police / crew / boss looks (armed) and a child side by side, drawn with the
 * real crowd material. Not part of the game build (vite builds index.html only); serve it with `npx vite` and open
 * /tools/lineup/lineup.html. Query: `view=front|three|side|back`, `from`/`to` (figure index range to frame),
 * `phase` (fixed gait phase in radians; animated when absent), `weight` (aim weight for the armed figures, 0..1),
 * `pose=handsUp|collapse` (every figure in that pose at `weight`), `fall=back|forward|crumpleLeft|crumpleRight&t=0.8`
 * (every figure `t` seconds into that knock-down).
 */
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  WebGPURenderer,
  type BufferGeometry,
  type Material,
} from 'three/webgpu';
import { CREW_BOSS_LOOK, CREW_LOOK, POLICE_LOOK, type Look } from '../../src/content/combat';
import { ANIMALS, OUTFITS, SKIN_TONES, type OutfitId } from '../../src/content/pedestrians';
import { InstanceBatch, packColor } from '../../src/engine/render/InstanceBatch';
import {
  createPedestrianGeometry,
  type HairStyle,
  type PedestrianOptions,
} from '../../src/game/factories/createPedestrianGeometry';
import { ANIMAL_REST_LIFT, createAnimalGeometry, type AnimalId } from '../../src/game/factories/createAnimalGeometry';
import {
  createRealisticCrowdMaterial,
  loadRealisticModels,
  realisticCrowdGeometry,
  specOf,
} from '../../src/game/factories/realisticHumans';
import { createStoolGeometry } from '../../src/game/factories/createStoolGeometry';
import { lookColors } from '../../src/game/player/OnFootPlayer';
import { fallPose, type FallKind } from '../../src/game/systems/WalkerCrowd';
import {
  ANIMAL_SIT_PITCH,
  SIT_DROP,
  createCrowdMaterial,
  encodeGait,
  encodeRoll,
  type GaitPose,
} from '../../src/game/world/CrowdMaterial';

interface Figure {
  readonly geometry: BufferGeometry;
  readonly colors: number[];
  readonly pose: GaitPose;
  readonly amp: number;
  /** Instance body lift (m) and pitch (rad), for resting animals and seated people. */
  readonly lift?: number;
  readonly pitch?: number;
  /** A stool: drawn at the position of the figure before it, 0.04 m behind. */
  readonly stool?: boolean;
  /** Own material (the realistic models' textured crowd material); default the shared crowd material. */
  readonly material?: Material;
}

type Rgb = readonly [number, number, number];

function outfitColors(id: OutfitId, variant: number): number[] {
  const o = OUTFITS.find((x) => x.id === id);
  if (!o) throw new Error(`unknown outfit ${id}`);
  const pick = (p: readonly Rgb[], k = 0): number => {
    const c = p[(variant + k) % p.length] as Rgb;
    return packColor(c[0], c[1], c[2]);
  };
  const skin = SKIN_TONES[(variant * 2) % SKIN_TONES.length] as Rgb;
  const bottom = o.matchingSuit ? o.top : o.bottom;
  return [
    packColor(skin[0], skin[1], skin[2]),
    pick(o.hair),
    pick(o.top),
    pick(bottom),
    pick(o.shoes),
    pick(o.accent),
    pick(o.headwear),
    0,
  ];
}

function armed(look: Look, opts: PedestrianOptions, pose: GaitPose): Figure {
  return { geometry: createPedestrianGeometry(look.outfit, {}, opts), colors: lookColors(look), pose, amp: 0 };
}

function walker(id: OutfitId, variant: number): Figure {
  return { geometry: createPedestrianGeometry(id), colors: outfitColors(id, variant), pose: 'none', amp: 0.9 };
}

const HAIR_STYLES: readonly HairStyle[] = [
  'short',
  'long',
  'full',
  'sidepart',
  'buzz',
  'ponytail',
  'bun',
  'braid',
  'bob',
  'elder',
  'none',
];
const WOMEN_HAIR: readonly HairStyle[] = ['long', 'ponytail', 'bun', 'braid', 'bob'];

/** Every hair style on one adult body, to judge the back of the head and the three-quarter view. */
function hairFigures(): Figure[] {
  return HAIR_STYLES.map((hair, i) => ({
    geometry: createPedestrianGeometry(WOMEN_HAIR.includes(hair) ? 'f_modern' : 'm_formal', { hair }),
    colors: outfitColors(WOMEN_HAIR.includes(hair) ? 'f_modern' : 'm_formal', i),
    pose: 'none',
    amp: 0,
  }));
}

function animalFigure(id: AnimalId, variant: number, pose: GaitPose): Figure {
  const a = ANIMALS.find((x) => x.id === id);
  if (!a) throw new Error(`unknown animal ${id}`);
  const c = a.coat[variant % a.coat.length] as Rgb;
  const sec = a.secondary[variant % a.secondary.length] as Rgb;
  const coat = packColor(c[0], c[1], c[2]);
  const rest = pose === 'animalSit' || pose === 'animalLie';
  return {
    geometry: createAnimalGeometry(id),
    colors: [coat, coat, coat, coat, coat, packColor(sec[0], sec[1], sec[2]), coat, 0],
    pose,
    amp: pose === 'none' ? 0.9 : 0,
    lift: rest ? ANIMAL_REST_LIFT[id] : 0,
    pitch: pose === 'animalSit' ? ANIMAL_SIT_PITCH : 0,
  };
}

/** Seated elders: each person is followed by the stool under them (seated figures at x, stool at x). */
function seatFigures(): Figure[] {
  const seated = (id: OutfitId, variant: number): Figure[] => [
    { ...walker(id, variant), pose: 'sit', amp: 0.05, lift: -SIT_DROP },
    { geometry: createStoolGeometry(), colors: [0, 0, 0, 0, 0, 0, 0, 0], pose: 'none', amp: 0, stool: true },
  ];
  return [...seated('m_rank_choxa', 0), ...seated('m_rank_choxa', 2), ...seated('m_formal', 1)];
}

function figures(set: string | null): Figure[] {
  if (set === 'hair') return hairFigures();
  if (set === 'seat') return seatFigures();
  if (set === 'animals') {
    return [
      animalFigure('cat', 0, 'none'),
      animalFigure('cat', 2, 'animalSit'),
      animalFigure('cat', 1, 'animalSit'),
      animalFigure('dog', 0, 'none'),
      animalFigure('dog', 1, 'animalLie'),
      animalFigure('dog', 3, 'animalLie'),
    ];
  }
  const ids: OutfitId[] = [
    'm_rank_choxa',
    'm_modern_casual',
    'm_tracksuit',
    'm_formal',
    'f_kras',
    'f_modern',
    'f_modern_hijab',
    'f_abaya',
    'k_child',
  ];
  return [
    ...ids.map((id) => walker(id, 0)),
    armed(POLICE_LOOK, { weapon: 'pistol' }, 'oneHand'),
    armed(CREW_LOOK, { weapon: 'rifle' }, 'twoHands'),
    armed(CREW_BOSS_LOOK, { weapon: 'pistol' }, 'oneHand'),
    walker('m_modern_casual', 2),
    walker('f_modern', 3),
  ];
}

/** Every realistic model (ADR-045) as the near crowd draws it, in its first crowd outfit's colours. */
async function realFigures(renderer: WebGPURenderer): Promise<Figure[]> {
  const models = await loadRealisticModels(renderer);
  return models.map((m, i) => {
    const [outfit] = specOf(m.id).crowd;
    if (!outfit) throw new Error(`lineup: ${m.id} has no crowd outfit`);
    return { ...walker(outfit, i), geometry: realisticCrowdGeometry(m, 1), material: createRealisticCrowdMaterial(m) };
  });
}

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const view = params.get('view') ?? 'front';
  const fixedPhase = params.has('phase') ? Number(params.get('phase')) : null;
  const weight = params.has('weight') ? Number(params.get('weight')) : 1;
  const forced = params.get('pose') as GaitPose | null;
  const fall = params.get('fall') as FallKind | null;
  const fallT = Number(params.get('t') ?? 0.8);
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL: true });
  await renderer.init();
  renderer.setPixelRatio(1);
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  const scene = new Scene();
  scene.background = new Color(0x8aa0b4);
  scene.add(new AmbientLight(0xffffff, 1.1));
  const sun = new DirectionalLight(0xfff2dd, 2.4);
  sun.position.set(3, 6, 5);
  scene.add(sun);
  const ground = new Mesh(new PlaneGeometry(60, 20), new MeshStandardMaterial({ color: 0x6b6f66 }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  const material = createCrowdMaterial({ bob: true });
  const list = params.get('set') === 'real' ? await realFigures(renderer) : figures(params.get('set'));
  const spacing =
    params.get('set') === 'hair'
      ? 0.6
      : params.get('set') === 'animals'
        ? 0.9
        : params.get('set') === 'seat'
          ? 1.3
          : 1.15;
  let people = 0;
  const slots = list.map((fig) => (fig.stool ? people - 1 : people++));
  const xOf = (i: number): number => ((slots[i] as number) - (people - 1) / 2) * spacing;
  const batches = list.map((fig, i) => {
    const batch = new InstanceBatch(fig.geometry, fig.material ?? material, 1);
    batch.add(fig.colors);
    scene.add(batch.mesh);
    batch.set(0, xOf(i), 0, 0, 0, 1, 0, 0, 0);
    return { batch, fig };
  });

  const from = Number(params.get('from') ?? 0);
  const to = Number(params.get('to') ?? list.length - 1);
  const cx = (xOf(from) + xOf(to)) / 2;
  const width = (to - from + 1) * spacing + 0.4;
  const camera = new PerspectiveCamera(24, window.innerWidth / window.innerHeight, 0.1, 200);
  const fitDist = width / (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
  const dist = params.has('dist') ? Number(params.get('dist')) : Math.max(fitDist, params.has('close') ? 0.9 : 3.2);
  const yaw = view === 'three' ? 0.6 : view === 'side' ? Math.PI / 2 : view === 'back' ? Math.PI : 0;
  camera.position.set(cx, 1.0, -dist);
  const lookY = Number(params.get('y') ?? 0.85);
  camera.position.y = lookY + 0.15;
  camera.lookAt(cx, lookY, 0);

  const flag = window as unknown as { __lineupFrames?: number };
  const start = performance.now();
  const frame = (): void => {
    const t = (performance.now() - start) / 1000;
    batches.forEach(({ batch, fig }, i) => {
      const phase = fixedPhase ?? t * 5 + i;
      if (fall) {
        const f = fallPose(fall, fallT);
        batch.set(0, xOf(i), f.lift, 0, yaw, 1, phase, f.gait, f.roll !== 0 ? encodeRoll(f.roll) : f.pitch);
      } else {
        const pose = forced ?? fig.pose;
        const amp = pose === 'none' ? fig.amp : 0.2;
        batch.set(0, xOf(i), fig.lift ?? 0, 0, yaw, 1, phase, encodeGait(amp, pose, weight), fig.pitch ?? 0);
      }
      batch.commit();
    });
    renderer.render(scene, camera);
    flag.__lineupFrames = (flag.__lineupFrames ?? 0) + 1;
    requestAnimationFrame(frame);
  };
  frame();
}

void main();
