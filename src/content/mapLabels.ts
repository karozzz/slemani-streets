import data from './mapLabels.json';
import { MapLabelsSchema } from './mapLabelData';

/** Street, district and place names baked from OpenStreetMap by tools/city/14-labels.ts (validated at load). */
export const MAP_LABELS = MapLabelsSchema.parse(data);
