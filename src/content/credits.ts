import { z } from 'zod';

/**
 * Credits shown on the title screen (ADR-032). Names and licences are proper nouns and stay untranslated; the
 * section headings and notes are translation keys (`credits.*`). `docs/CREDITS.md` is the source of truth and a unit
 * test checks every name here appears in it.
 */

export const GAME_VERSION = '0.1.0';

export const CreditEntrySchema = z.object({
  name: z.string().min(1),
  license: z.string().min(1),
  url: z.url().optional(),
  /** Legal attribution sentence that must be shown verbatim. */
  notice: z.string().min(1).optional(),
});
export type CreditEntry = z.infer<typeof CreditEntrySchema>;

export const CreditSectionSchema = z.object({
  id: z.enum(['map', 'software', 'fonts', 'art', 'references']),
  /** Translation key of the heading. */
  titleKey: z.string().regex(/^credits\.[a-zA-Z]+$/),
  /** Translation key of an introductory note, if any. */
  noteKey: z
    .string()
    .regex(/^credits\.[a-zA-Z]+$/)
    .optional(),
  entries: z.array(CreditEntrySchema),
});
export type CreditSection = z.infer<typeof CreditSectionSchema>;

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const COPERNICUS_ATTRIBUTION =
  'Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.';

export const CREDIT_SECTIONS: readonly CreditSection[] = z.array(CreditSectionSchema).parse([
  {
    id: 'map',
    titleKey: 'credits.data',
    noteKey: 'credits.dataNote',
    entries: [
      {
        name: 'OpenStreetMap contributors',
        license: 'ODbL 1.0',
        url: 'https://www.openstreetmap.org/copyright',
        notice: OSM_ATTRIBUTION,
      },
      { name: 'Overture Maps Foundation', license: 'ODbL / CDLA-Permissive-2.0', url: 'https://overturemaps.org' },
      { name: 'Microsoft Global ML Building Footprints', license: 'CDLA-Permissive-2.0' },
      { name: 'Overture places', license: 'CDLA-Permissive-2.0' },
      {
        name: 'Copernicus DEM GLO-30',
        license: 'COPERNICUS',
        url: 'https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model',
        notice: COPERNICUS_ATTRIBUTION,
      },
    ],
  },
  {
    id: 'software',
    titleKey: 'credits.software',
    entries: [
      { name: 'three.js', license: 'MIT', url: 'https://threejs.org' },
      { name: 'Rapier', license: 'Apache-2.0', url: 'https://rapier.rs' },
      { name: 'three-mesh-bvh', license: 'MIT', url: 'https://github.com/gkjohnson/three-mesh-bvh' },
      { name: 'miniplex', license: 'MIT', url: 'https://github.com/hmans/miniplex' },
      { name: 'React', license: 'MIT', url: 'https://react.dev' },
      { name: 'zustand', license: 'MIT', url: 'https://github.com/pmndrs/zustand' },
      { name: 'i18next / react-i18next', license: 'MIT', url: 'https://www.i18next.com' },
      { name: 'lil-gui', license: 'MIT', url: 'https://lil-gui.georgealways.com' },
      { name: 'zod', license: 'MIT', url: 'https://zod.dev' },
      { name: 'hyparquet-compressors', license: 'MIT', url: 'https://github.com/hyparam/hyparquet-compressors' },
      { name: 'hyparquet', license: 'MIT', url: 'https://github.com/hyparam/hyparquet' },
      { name: 'geotiff.js', license: 'MIT', url: 'https://geotiffjs.github.io' },
      { name: 'earcut', license: 'ISC', url: 'https://github.com/mapbox/earcut' },
      { name: '@gltf-transform', license: 'MIT', url: 'https://gltf-transform.dev' },
      { name: 'meshoptimizer', license: 'MIT', url: 'https://meshoptimizer.org' },
    ],
  },
  {
    id: 'fonts',
    titleKey: 'credits.fonts',
    entries: [
      {
        name: 'Noto Sans Arabic',
        license: 'SIL OFL 1.1',
        url: 'https://fonts.google.com/noto/specimen/Noto+Sans+Arabic',
      },
    ],
  },
  { id: 'art', titleKey: 'credits.art', noteKey: 'credits.artNote', entries: [] },
  {
    id: 'references',
    titleKey: 'credits.references',
    noteKey: 'credits.referencesNote',
    entries: [
      { name: 'StreetRove', license: 'MIT' },
      { name: 'Sketchbook', license: 'MIT' },
      { name: 'Streets GL', license: 'MIT' },
      { name: 'Godot demo projects', license: 'MIT' },
    ],
  },
]);
