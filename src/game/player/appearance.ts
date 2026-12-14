import { CLOTH_COLORS, HAIR_COLORS, baseOutfit, type BaseOutfit, type Character } from '../../content/character';
import { SKIN_TONES } from '../../content/pedestrians';
import { packColor } from '../../engine/render/InstanceBatch';
import type { LookOverrides } from '../factories/createPedestrianGeometry';

type Rgb = readonly [number, number, number];

const pack = (c: Rgb | undefined): number => (c ? packColor(c[0], c[1], c[2]) : 0);
/** Traditional jamana (head wrap) stays light; the rest follows the chosen colours. */
const JAMANA: Rgb = [0.93, 0.92, 0.88];
/**
 * The accent slot per outfit: the shirt of the casual look, the tracksuit stripe, the formal tie, the bag and hair ties
 * of the modern woman, the trim of the abaya (the kras vest is gold, the choxa sash has its own woven colours).
 */
const ACCENTS: Readonly<Record<BaseOutfit, Rgb>> = {
  m_modern_casual: [0.84, 0.83, 0.78],
  m_tracksuit: [0.86, 0.86, 0.82],
  m_formal: [0.5, 0.11, 0.13],
  m_rank_choxa: [0.2, 0.2, 0.2],
  f_modern: [0.16, 0.46, 0.46],
  f_modern_hijab: [0.2, 0.2, 0.2],
  f_kras: [0.85, 0.68, 0.25],
  f_abaya: [0.72, 0.62, 0.42],
};

/** Packed colour slots (skin, hair, top, bottom, shoes, accent, headwear) for a saved character. */
export function characterColors(c: Character): number[] {
  const outfit = baseOutfit(c.outfit);
  const top = CLOTH_COLORS[c.top];
  const headwear =
    outfit === 'm_rank_choxa'
      ? JAMANA
      : outfit === 'f_modern_hijab' || outfit === 'f_abaya'
        ? top
        : HAIR_COLORS[c.hairColor];
  // A traditional suit (rank u choxa) and the abaya are one colour top to bottom.
  const bottom = outfit === 'm_rank_choxa' || outfit === 'f_abaya' ? top : CLOTH_COLORS[c.bottom];
  return [
    pack(SKIN_TONES[c.skin]),
    pack(HAIR_COLORS[c.hairColor]),
    pack(top),
    pack(bottom),
    pack(CLOTH_COLORS[c.shoes]),
    pack(ACCENTS[outfit]),
    pack(headwear),
    0,
  ];
}

/**
 * Hair style, moustache and beard for the model (facial hair only on men's outfits; covered hair stays covered).
 */
export function characterLook(c: Character): LookOverrides {
  const outfit = baseOutfit(c.outfit);
  const covered = outfit === 'f_modern_hijab' || outfit === 'f_abaya';
  return {
    ...(covered ? {} : { hair: c.hair }),
    moustache: c.outfit.startsWith('m_') && (c.moustache || c.beard),
    beard: c.outfit.startsWith('m_') && c.beard,
  };
}
