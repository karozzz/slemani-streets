/**
 * Blender-built part models (tools/landmarks/build_*.py → public/models). Each replaces its procedural part once
 * loaded; the procedural one stays where a file is missing or fails.
 */
export const BLENDER_PART_URL = {
  body: (outfit: string): string => `/models/body_${outfit}.glbz`,
  head: (sex: string): string => `/models/head_${sex}.glbz`,
  weapon: (id: string): string => `/models/weapon_${id}.glbz`,
  car: (model: string, taxi: boolean): string => `/models/car_${model}${taxi ? '_taxi' : ''}.glbz`,
  prop: (name: string): string => `/models/prop_${name}.glbz`,
} as const;
