import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Group, MeshStandardNodeMaterial, SkinnedMesh, Texture } from 'three/webgpu';
import {
  REALISTIC_HUMANS,
  REALISTIC_IDS,
  encodeLook,
  pickLook,
  playerLook,
  splitCast,
  realisticFor,
} from '../../src/content/realisticHumans';
import { mulberry32 } from '../../src/game/world/dressingPlacement';
import { DEFAULT_CHARACTER, PLAYER_OUTFITS } from '../../src/content/character';
import { LEG_SWING, gaitAmp } from '../../src/game/world/CrowdMaterial';
import { Physics } from '../../src/engine/physics/Physics';
import { Limb } from '../../src/game/factories/meshKit';
import {
  buildRealisticRig,
  parseRealisticGeometry,
  realisticCrowdGeometry,
  specOf,
  type RealisticModel,
} from '../../src/game/factories/realisticHumans';
import {
  FootAnimator,
  NO_LEG_LIMIT,
  POSE_BONE_NAMES,
  type FootInput,
  type LegLimit,
} from '../../src/game/player/footAnimator';
import { OnFootPlayer } from '../../src/game/player/OnFootPlayer';
import { JOINTS, applyFootPose } from '../../src/game/player/playerRig';
import { Vector3 } from 'three/webgpu';

async function load(id: (typeof REALISTIC_IDS)[number]): Promise<RealisticModel> {
  const zipped = readFileSync(`public/models/characters/${id}.glbz`);
  const glb = gunzipSync(zipped);
  const geo = await parseRealisticGeometry(id, glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength));
  return { ...geo, albedo: new Texture(), normal: () => Promise.resolve(new Texture()) };
}

/** Triangles one person shows: the other looks' hair styles and facial hair (tags 2–5) collapse in the shader. */
const triangles = (m: RealisticModel, lod: 0 | 1 | 2): number => {
  const index = m.lods[lod].getIndex();
  const rig = m.lods[lod].getAttribute('_rig');
  let n = 0;
  for (let i = 0; i < (index?.count ?? 0); i += 3) if (rig.getZ(index?.getX(i) ?? 0) < 2) n++;
  return n;
};

describe.each(REALISTIC_IDS)('realistic character %s', (id) => {
  it('skins every vertex to two valid bones with the pelvis at the game hip height', async () => {
    const model = await load(id);
    const rig = buildRealisticRig(model, new MeshStandardNodeMaterial());
    expect(Object.keys(rig.bones).sort()).toEqual([...POSE_BONE_NAMES].sort());
    expect(rig.mesh.skeleton.bones.length).toBe(POSE_BONE_NAMES.length);
    expect(rig.bones.pelvis.position.y).toBeCloseTo(JOINTS.hip, 3);
    expect(rig.bones.upperArmL.position.x).toBeLessThan(-0.1);
    expect(rig.bones.upperArmR.position.x).toBeGreaterThan(0.1);
    expect(rig.bones.thighL.position.x).toBeLessThan(0);
    expect(rig.bones.thighR.position.x).toBeGreaterThan(0);
    const index = rig.mesh.geometry.getAttribute('skinIndex');
    const weight = rig.mesh.geometry.getAttribute('skinWeight');
    const pos = rig.mesh.geometry.getAttribute('position');
    let leftLegOnLeft = 0;
    let leftLeg = 0;
    for (let i = 0; i < index.count; i++) {
      expect(weight.getX(i) + weight.getY(i)).toBeCloseTo(1, 5);
      expect(weight.getZ(i) + weight.getW(i)).toBe(0);
      expect(index.getX(i)).toBeLessThan(POSE_BONE_NAMES.length);
      expect(index.getY(i)).toBeLessThan(POSE_BONE_NAMES.length);
      if (POSE_BONE_NAMES[index.getX(i)] === 'shinL') {
        leftLeg++;
        if (pos.getX(i) < 0) leftLegOnLeft++;
      }
    }
    // The left shin (the game's -X side) really is on the left: mirrored weights would make the legs cross. (Baggy
    // shal trousers reach a little past the middle once the legs are straightened.)
    expect(leftLeg).toBeGreaterThan(100);
    expect(leftLegOnLeft / leftLeg).toBeGreaterThan(0.8);
    expect(rig.shoulderGap).toBeGreaterThan(0.3);
    rig.dispose();
  });

  it('stands with the feet under the hips and walks and runs with them close to the centre line', async () => {
    const model = await load(id);
    // MakeHuman's rest pose has the feet ~40 cm apart; bound like that, the legs stayed bow-legged in every gait.
    const idle = ankleGaps(model, 0);
    expect(idle.max).toBeLessThan(0.24);
    expect(idle.min).toBeGreaterThan(0.16);
    for (const [speed, widest] of [
      [1.6, 0.16],
      [4.2, 0.13],
      [6.8, 0.13],
    ] as const) {
      const gait = ankleGaps(model, speed);
      expect(gait.max, `${id} at ${speed} m/s`).toBeLessThan(widest);
      expect(gait.min, `${id} at ${speed} m/s: the feet must not cross`).toBeGreaterThan(0.04);
      // A planted foot stays on its line: a twisting pelvis must not sweep the legs across the body.
      expect(gait.wander, `${id} at ${speed} m/s`).toBeLessThan(0.07);
    }
  });

  it('fits the size limits: triangles per LOD and download', async () => {
    const model = await load(id);
    expect(triangles(model, 0)).toBeLessThan(45000);
    const kB = (f: string): number => readFileSync(`public/models/characters/${f}`).byteLength / 1024;
    expect(kB(`${id}.glbz`)).toBeLessThan(400);
    expect(kB(`${id}_albedo.ktx2`)).toBeLessThan(640);
    expect(kB(`${id}_normal.ktx2`)).toBeLessThan(300);
  });

  it('fits the crowd budgets and swings legs about the hips (above the knee under a long skirt)', async () => {
    const model = await load(id);
    const { longSkirt } = specOf(id);
    const legPivot = longSkirt ? model.joints.shinL[1] + REALISTIC_HUMANS.skirtPivotAboveKnee : JOINTS.hip;
    expect(triangles(model, 0)).toBeLessThan(45000);
    expect(triangles(model, 1)).toBeLessThanOrEqual(6000);
    expect(triangles(model, 2)).toBeLessThanOrEqual(1500);
    for (const lod of [1, 2] as const) {
      const g = realisticCrowdGeometry(model, lod);
      const rig = g.getAttribute('rig');
      const part = g.getAttribute('part');
      const limbs = new Set<number>();
      let legL = 0;
      let legLOnLeft = 0;
      for (let i = 0; i < rig.count; i++) {
        const limb = rig.getX(i);
        limbs.add(limb);
        expect(part.getX(i)).toBeLessThanOrEqual(7);
        if (limb === Limb.legL || limb === Limb.legR) expect(rig.getY(i)).toBeCloseTo(legPivot, 2);
        // A limb's vertices sit on its own side and height: the head above the shoulders, the left leg on -X.
        if (limb === Limb.head) expect(g.getAttribute('position').getY(i)).toBeGreaterThan(1.3);
        if (limb === Limb.legL) {
          legL++;
          if (g.getAttribute('position').getX(i) < 0.02) legLOnLeft++;
        }
      }
      expect(legLOnLeft / legL).toBeGreaterThan(0.97);
      for (const l of [Limb.body, Limb.legL, Limb.legR, Limb.armL, Limb.armR, Limb.head]) expect(limbs).toContain(l);
    }
  });
});

describe('long skirts in the crowd', () => {
  it('keeps the feet under the hem at a full walking stride', async () => {
    for (const spec of REALISTIC_HUMANS.models.filter((m) => m.longSkirt)) {
      const model = await load(spec.id);
      const g = realisticCrowdGeometry(model, 1);
      const pos = g.getAttribute('position');
      const rig = g.getAttribute('rig');
      const part = g.getAttribute('part');
      // Hem half-depth (front/back) at ankle height, and the farthest a shoe gets at the fastest crowd walk (1.4 m/s).
      let hem = 0;
      let hemLow = Infinity;
      let foot = 0;
      const angle = LEG_SWING * gaitAmp(1.4);
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (rig.getX(i) === Limb.hem) hemLow = Math.min(hemLow, y);
        if (rig.getX(i) === Limb.hem && y < 0.2) hem = Math.max(hem, Math.abs(pos.getZ(i)));
        if ((rig.getX(i) === Limb.legL || rig.getX(i) === Limb.legR) && part.getX(i) === 4) {
          const dy = y - rig.getY(i);
          const dz = pos.getZ(i) - rig.getZ(i);
          const swung = rig.getZ(i) + dy * Math.sin(angle) + dz * Math.cos(angle);
          foot = Math.max(foot, Math.abs(swung), Math.abs(rig.getZ(i) - dy * Math.sin(angle) + dz * Math.cos(angle)));
        }
      }
      // A mid-calf coat shows trousered legs stepping under it, as in life; floor-length hems must hide the feet.
      if (hemLow > 0.12) continue;
      expect(hem, spec.id).toBeGreaterThan(0.15);
      // A toe may peek out at the front (as it does in life), never the shin: allow 6 cm past the hem.
      expect(foot, spec.id).toBeLessThan(hem + 0.06);
    }
  });
});

/** Moving straight ahead at `speed` m/s on the ground, hands free. */
const straightAhead = (speed: number): FootInput => ({
  speed,
  forwardSpeed: speed,
  rightSpeed: 0,
  yawRate: 0,
  grounded: true,
  verticalSpeed: 0,
  landings: 0,
  landSpeed: 0,
  crouched: false,
  sprinting: speed > 5.5,
  armPose: 'none',
  aimPitch: 0,
  downTime: -1,
  hold: 'none',
  punch: -1,
  lookYaw: 0,
  lookPitch: 0,
  exit: -1,
  swap: -1,
});

/**
 * Sideways gap (m) between the ankles over two seconds at `speed` m/s (after the gait has settled), and how far
 * either ankle wanders sideways over the cycle.
 */
function ankleGaps(model: RealisticModel, speed: number): { min: number; max: number; wander: number } {
  const rig = buildRealisticRig(model, new MeshStandardNodeMaterial());
  const a = new FootAnimator();
  a.legLimit = rig.legLimit;
  a.hipGap = rig.hipGap;
  const inp = straightAhead(speed);
  const l = new Vector3();
  const r = new Vector3();
  let min = Infinity;
  let max = -Infinity;
  let lMin = Infinity;
  let lMax = -Infinity;
  for (let f = 0; f < 240; f++) {
    applyFootPose(rig, a.update(inp, 1 / 60));
    rig.mesh.updateMatrixWorld(true);
    if (f < 120) continue;
    rig.bones.footL.getWorldPosition(l);
    rig.bones.footR.getWorldPosition(r);
    min = Math.min(min, r.x - l.x);
    max = Math.max(max, r.x - l.x);
    lMin = Math.min(lMin, l.x);
    lMax = Math.max(lMax, l.x);
  }
  rig.dispose();
  return { min, max, wander: lMax - lMin };
}

/**
 * How far (m) a shoe gets behind the back of the lower skirt over two seconds at `speed` m/s, with the gait held to
 * `limit` (the model faces -Z, so behind is +Z).
 */
function shoeBehindHem(model: RealisticModel, limit: LegLimit, speed: number): number {
  const rig = buildRealisticRig(model, new MeshStandardNodeMaterial());
  const part = rig.mesh.geometry.getAttribute('part');
  const pos = rig.mesh.geometry.getAttribute('position');
  const shoes: number[] = [];
  const hem: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    if (part.getX(i) === 4) shoes.push(i);
    else if (pos.getY(i) < 0.3 && pos.getY(i) > 0.05 && part.getX(i) !== 0) hem.push(i);
  }
  const a = new FootAnimator();
  a.legLimit = limit;
  const inp = straightAhead(speed);
  const v = new Vector3();
  const maxZ = (ids: number[]): number => {
    let m = -Infinity;
    for (const i of ids) m = Math.max(m, rig.mesh.getVertexPosition(i, v).z);
    return m;
  };
  let worst = -Infinity;
  for (let f = 0; f < 120; f++) {
    applyFootPose(rig, a.update(inp, 1 / 60));
    rig.mesh.updateMatrixWorld(true);
    rig.mesh.skeleton.update();
    if (f >= 40 && f % 2 === 0) worst = Math.max(worst, maxZ(shoes) - maxZ(hem));
  }
  rig.dispose();
  return worst;
}

describe('the player in a long skirt', () => {
  it('keeps the shoes behind the hem at a full walk, run and sprint', async () => {
    for (const id of ['woman_hijab', 'woman_kras'] as const) {
      const model = await load(id);
      const limit = buildRealisticRig(model, new MeshStandardNodeMaterial()).legLimit;
      for (const speed of [1.6, 4, 7]) {
        expect(shoeBehindHem(model, limit, speed), `${id} at ${speed} m/s`).toBeLessThan(0);
      }
      // Without the limit the heel does kick out behind the hem (the bug this guards).
      expect(shoeBehindHem(model, NO_LEG_LIMIT, 4), id).toBeGreaterThan(0);
    }
  });
});

describe('headscarf', () => {
  it('falls loose from the back of the head past the nape, round the neck and over the shoulders', async () => {
    for (const id of ['woman_hijab', 'woman_coat'] as const) {
      const model = await load(id);
      const g = model.lods[0];
      const pos = g.getAttribute('position');
      const rig = g.getAttribute('_rig');
      const neck = model.joints.head;
      const shoulderY = model.joints.upperArmR[1];
      let lowest = Infinity;
      let widest = 0;
      // How far the cloth stands behind the neck joint (+Z is the back) at the nape and over the hair at the back.
      let nape = 0;
      let bun = 0;
      const round = new Set<number>();
      for (let i = 0; i < pos.count; i++) {
        if (rig.getY(i) !== 6) continue;
        const x = pos.getX(i);
        const y = pos.getY(i);
        const back = pos.getZ(i) - neck[2];
        lowest = Math.min(lowest, y);
        widest = Math.max(widest, Math.abs(x));
        if (Math.abs(y - (neck[1] + 0.05)) < 0.025) nape = Math.max(nape, back);
        if (Math.abs(y - (neck[1] + 0.15)) < 0.025) bun = Math.max(bun, back);
        // Quadrant round the neck (front, right, back, left) of scarf points between the shoulders and the jaw.
        if (y > shoulderY && y < neck[1]) round.add(Math.floor((Math.atan2(back, x) / Math.PI + 1.25) * 2) % 4);
      }
      expect(round.size, id).toBe(4);
      expect(lowest, id).toBeLessThan(shoulderY - 0.12);
      expect(widest, id).toBeGreaterThan(model.joints.upperArmR[0]);
      // A skull-tight scarf pinches in at the nape (about half the depth at the bun); a draped one hangs on.
      expect(nape / bun, id).toBeGreaterThan(0.65);
    }
  });
});

describe('realistic player switch', () => {
  it('maps player outfits to models of the right sex', () => {
    for (const outfit of PLAYER_OUTFITS) {
      const spec = realisticFor(outfit);
      if (outfit === 'm_tracksuit') expect(spec).toBeUndefined();
      else expect(spec?.sex, outfit).toBe(outfit.startsWith('f_') ? 'f' : 'm');
    }
  });

  it('wears the model of the saved outfit, the procedural body without one, and frees the old one', async () => {
    const models = await Promise.all(REALISTIC_IDS.map(load));
    const root = new Group();
    const player = new OnFootPlayer(await Physics.create(), root);
    player.useRealistic(models);
    const count = (): number | undefined =>
      root.children.find((c): c is SkinnedMesh => c instanceof SkinnedMesh)?.geometry.getAttribute('position').count;
    const lod0 = (id: string): number | undefined =>
      models.find((m) => m.id === id)?.lods[0].getAttribute('position').count;
    player.setLook({ ...DEFAULT_CHARACTER, outfit: 'f_kras' });
    expect(count()).toBe(lod0('woman_kras'));
    player.setLook({ ...DEFAULT_CHARACTER, outfit: 'm_rank_choxa' });
    expect(count()).toBe(lod0('man_shal'));
    player.setLook({ ...DEFAULT_CHARACTER, outfit: 'm_tracksuit' });
    expect(models.map((m) => m.lods[0].getAttribute('position').count)).not.toContain(count());
    player.dispose();
  });

  it('loads normal maps only for the models the player has worn', async () => {
    const asked: string[] = [];
    const models = (await Promise.all(REALISTIC_IDS.map(load))).map((m) => ({
      ...m,
      normal: () => {
        asked.push(m.id);
        return Promise.resolve(new Texture());
      },
    }));
    const player = new OnFootPlayer(await Physics.create(), new Group());
    player.setLook({ ...DEFAULT_CHARACTER, outfit: 'f_kras' });
    player.useRealistic(models);
    player.setLook({ ...DEFAULT_CHARACTER, outfit: 'm_tracksuit' });
    player.setLook({ ...DEFAULT_CHARACTER, outfit: 'f_kras' });
    expect(new Set(asked)).toEqual(new Set(['woman_kras']));
    player.dispose();
  });
});

describe('crowd looks', () => {
  it('draws hair styles, facial hair and builds by their weights, only from pieces the model has', async () => {
    const rnd = mulberry32(7);
    const man = specOf('man_shal_stripe');
    const counts = { hair: [0, 0, 0, 0], beard: [0, 0, 0], build: [0, 0, 0] };
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const look = pickLook(man, rnd);
      counts.hair[look.hair]! += 1;
      counts.beard[look.beard]! += 1;
      counts.build[look.build]! += 1;
      const code = encodeLook(look);
      expect([code % 4, Math.floor(code / 4) % 4, Math.floor(code / 16)]).toEqual([look.hair, look.beard, look.build]);
    }
    // Two styles on this model, never a third or none; beards and builds follow their weights within 2 %.
    expect(counts.hair[0]).toBe(0);
    expect(counts.hair[3]).toBe(0);
    expect(Math.abs((counts.hair[1] ?? 0) / n - 0.5)).toBeLessThan(0.02);
    const beards = man.beard ?? [0, 0, 0];
    const beardTotal = beards[0] + beards[1] + beards[2];
    beards.forEach((w, i) => expect(Math.abs((counts.beard[i] ?? 0) / n - w / beardTotal)).toBeLessThan(0.02));
    REALISTIC_HUMANS.builds.forEach((b, i) =>
      expect(Math.abs((counts.build[i] ?? 0) / n - b.weight)).toBeLessThan(0.02),
    );
    // Women carry no facial hair; a scarf model no hair style.
    for (let i = 0; i < 200; i++) {
      expect(pickLook(specOf('woman_modern'), rnd).beard).toBe(0);
      expect(pickLook(specOf('woman_hijab'), rnd).hair).toBe(0);
    }
    // The shipped crowd LOD carries every tag the spec draws; the player's LOD only the model's own hair.
    const tags = (m: RealisticModel, lod: 0 | 1): Set<number> => {
      const r = m.lods[lod].getAttribute('_rig');
      return new Set(Array.from({ length: r.count }, (_, i) => r.getZ(i)));
    };
    const casual = await load('man_casual');
    expect([...tags(casual, 1)].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect([...tags(casual, 0)].sort()).toEqual([0, 1]);
  });
});

describe('player looks', () => {
  const decode = (code: number): number[] => [code % 4, Math.floor(code / 4) % 4, Math.floor(code / 16)];

  it('maps the creator hair, facial hair and build to the model, and round-trips the packed look', () => {
    const man = specOf('man_casual');
    const bearded = { ...DEFAULT_CHARACTER, hair: 'sidepart' as const, moustache: true, beard: true, build: 2 };
    expect(playerLook(man, DEFAULT_CHARACTER)).toEqual({ hair: 1, beard: 0, build: 1 });
    expect(playerLook(man, bearded)).toEqual({ hair: 2, beard: 2, build: 2 });
    expect(playerLook(man, { ...DEFAULT_CHARACTER, moustache: true, hair: 'none' })).toEqual({
      hair: 0,
      beard: 1,
      build: 1,
    });
    // A style past the model's count falls back to its own cut; women and scarves get no beard or hair tag.
    expect(playerLook(specOf('man_shal_stripe'), { ...bearded, hair: 'full' }).hair).toBe(1);
    expect(playerLook(specOf('woman_modern'), bearded).beard).toBe(0);
    expect(playerLook(specOf('woman_hijab'), DEFAULT_CHARACTER).hair).toBe(0);
    for (const look of [playerLook(man, bearded), playerLook(man, DEFAULT_CHARACTER)]) {
      expect(decode(encodeLook(look))).toEqual([look.hair, look.beard, look.build]);
    }
  });

  it('wears the crowd beard and alternate hair on the player body, widened by the build', async () => {
    const model = await load('man_casual');
    const tris = (look: Parameters<typeof buildRealisticRig>[2]): number =>
      (buildRealisticRig(model, new MeshStandardNodeMaterial(), look).mesh.geometry.getIndex()?.count ?? 0) / 3;
    const own = tris({ hair: 1, beard: 0, build: 1 });
    expect(own).toBe((model.lods[0].getIndex()?.count ?? 0) / 3);
    expect(tris({ hair: 1, beard: 2, build: 1 })).toBeGreaterThan(tris({ hair: 1, beard: 1, build: 1 }));
    expect(tris({ hair: 1, beard: 1, build: 1 })).toBeGreaterThan(own);
    expect(tris({ hair: 0, beard: 0, build: 1 })).toBeLessThan(own);
    expect(tris({ hair: 2, beard: 0, build: 1 })).toBeGreaterThan(tris({ hair: 0, beard: 0, build: 1 }));
    const gap = (build: number): number =>
      buildRealisticRig(model, new MeshStandardNodeMaterial(), { hair: 1, beard: 0, build }).shoulderGap;
    expect(gap(2)).toBeGreaterThan(gap(1));
    expect(gap(0)).toBeLessThan(gap(1));
  });
});

describe('splitCast', () => {
  it('loads the player model first and every other model after, none twice', () => {
    const { player, rest } = splitCast('m_formal');
    expect(player.map((m) => m.id)).toEqual(['man_suit']);
    expect(rest).toHaveLength(REALISTIC_HUMANS.models.length - 1);
    expect(rest.some((m) => m.id === 'man_suit')).toBe(false);
  });
  it('keeps the whole cast for the rest when the outfit has no realistic model', () => {
    expect(splitCast('tracksuit' as never).player).toEqual([]);
  });
});
