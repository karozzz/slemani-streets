import { z } from 'zod';

/**
 * Slemani street and park trees. The baked tree instances only say "a tree here"; the species is chosen at runtime
 * from the nearest road. Slemani sits ~850 m up with snowy winters, so no palms (the Erbil build lines its boulevards
 * with them): pines, cypress and eucalyptus on the main roads, mulberry and olive in side streets, pines in the parks.
 * First guess for G to review.
 */
export const TREE_SPECIES = [
  'date_palm',
  'fan_palm',
  'mulberry',
  'olive',
  'eucalyptus',
  'cypress',
  'aleppo_pine',
] as const;
export type TreeSpecies = (typeof TREE_SPECIES)[number];

export type SpeciesWeights = Partial<Record<TreeSpecies, number>>;

export const TREE_CONTEXT: {
  readonly reach: { readonly boulevardReach: number; readonly streetReach: number };
  readonly boulevard: SpeciesWeights;
  readonly street: SpeciesWeights;
  readonly park: SpeciesWeights;
  readonly median: SpeciesWeights;
} = {
  /**
   * A tree within a trunk / primary / secondary road's half width plus `boulevardReach` m is a boulevard tree, within
   * any other road's half width plus `streetReach` a street tree; farther away a park tree.
   */
  reach: { boulevardReach: 9, streetReach: 7 },
  boulevard: { aleppo_pine: 0.35, cypress: 0.35, eucalyptus: 0.3 },
  street: { mulberry: 0.35, cypress: 0.3, eucalyptus: 0.2, olive: 0.15 },
  park: { aleppo_pine: 0.3, mulberry: 0.2, cypress: 0.2, eucalyptus: 0.2, olive: 0.1 },
  /** Raised medians (runtime street dressing): mostly palms, some cypress. */
  median: { date_palm: 0.55, fan_palm: 0.3, cypress: 0.15 },
};

export const TreeLodSchema = z.object({
  /**
   * Tree cells whose square is farther than this from the player (metres) draw each tree as its ≤ 40-triangle far
   * silhouette (game/world/treeModels.ts) instead of the 100–500-triangle model. Per tier; 0 = far meshes only.
   */
  farFrom: z.object({ high: z.number().min(0), medium: z.number().min(0), low: z.number().min(0) }),
  /** Each chunk's trees are split into `cells` × `cells` squares that switch near/far on their own. */
  cells: z.number().int().min(1).max(8),
  /** Per tier, tree cells farther than this (m) cast no sun shadow (Medium's shadow pass, §13 budget). */
  shadowFrom: z.object({ high: z.number().positive(), medium: z.number().positive(), low: z.number().positive() }),
});
export type TreeLodConfig = z.infer<typeof TreeLodSchema>;

export const TREE_LOD: TreeLodConfig = TreeLodSchema.parse({
  farFrom: { high: 140, medium: 140, low: 0 },
  cells: 3,
  shadowFrom: { high: 100_000, medium: 60, low: 60 },
});

/** Weighted pick by `u` in [0, 1). */
export function pickSpecies(weights: SpeciesWeights, u: number): TreeSpecies {
  const entries = Object.entries(weights) as Array<[TreeSpecies, number]>;
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let acc = 0;
  for (const [species, w] of entries) {
    acc += w / total;
    if (u < acc) return species;
  }
  return (entries[entries.length - 1] ?? ['mulberry', 1])[0];
}
