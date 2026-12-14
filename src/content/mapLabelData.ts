import { z } from 'zod';

/** One map label baked by tools/city/14-labels.ts from OpenStreetMap (local metres, ADR-010 projection). */
export const MapLabelSchema = z.object({
  kind: z.enum(['street', 'district', 'place']),
  /** 1 = most important; shown from further out. */
  rank: z.number().int().min(1).max(4),
  text: z.object({ ckb: z.string().optional(), en: z.string().optional(), ar: z.string().optional() }),
  x: z.number(),
  z: z.number(),
});
export type MapLabel = z.infer<typeof MapLabelSchema>;
export const MapLabelsSchema = z.array(MapLabelSchema);

/** The label in the UI language: Sorani by default, English/Arabic where OSM has them, else the Sorani name. */
export function labelText(label: MapLabel, lang: string): string {
  const t = label.text;
  if (lang === 'en') return t.en ?? t.ckb ?? t.ar ?? '';
  if (lang === 'ar') return t.ar ?? t.ckb ?? t.en ?? '';
  return t.ckb ?? t.en ?? t.ar ?? '';
}
