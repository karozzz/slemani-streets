import type { OutfitId } from '../../content/pedestrians';
import { loadPartMesh } from './loadPartModel';
import type { PartMesh } from './meshKit';
import { assetUrl } from '../../engine/streaming/assetUrl';
import { BLENDER_PART_URL } from '../../content/blenderParts';

/**
 * Blender bodies (tools/landmarks/build_bodies.py → /models/body_<outfit>.glbz): everything below the head, rigged
 * per vertex. Loaded once before any character is built; an outfit whose file fails keeps the procedural body.
 */
const bodies: Partial<Record<OutfitId, PartMesh>> = {};

export function blenderBody(outfit: OutfitId): PartMesh | null {
  return bodies[outfit] ?? null;
}

export async function loadBlenderBodies(outfits: readonly OutfitId[]): Promise<void> {
  await Promise.all(
    outfits.map(async (outfit) => {
      try {
        bodies[outfit] = await loadPartMesh(assetUrl(BLENDER_PART_URL.body(outfit)), true);
      } catch (err) {
        console.error(`body_${outfit}: keeping the procedural body`, err);
      }
    }),
  );
}
