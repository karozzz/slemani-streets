import type { BodySex } from '../../content/pedestrians';
import { loadPartMesh } from './loadPartModel';
import type { PartMesh } from './meshKit';
import { assetUrl } from '../../engine/streaming/assetUrl';
import { BLENDER_PART_URL } from '../../content/blenderParts';

/**
 * Blender faces (tools/landmarks/build_heads.py → /models/head_<sex>.glbz): loaded once before any character is
 * built; until then (or if a file fails) the procedural face is used.
 */
const heads: Partial<Record<BodySex, PartMesh>> = {};

export function blenderHead(sex: BodySex): PartMesh | null {
  return heads[sex] ?? null;
}

export async function loadBlenderHeads(): Promise<void> {
  await Promise.all(
    (['man', 'woman'] as const).map(async (sex) => {
      try {
        heads[sex] = await loadPartMesh(assetUrl(BLENDER_PART_URL.head(sex)), false);
      } catch (err) {
        console.error(`head_${sex}: keeping the procedural face`, err);
      }
    }),
  );
}
