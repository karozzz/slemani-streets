import { MAP_PLACES, MAP_STYLE, PLACE_COLORS, type MapPlace } from '../../content/map';
import { labelText, type MapLabel } from '../../content/mapLabelData';
import { makeProjection } from '../../engine/geo/projection';
import type { LoadedMap } from './cityMap';
import { drawBlip, drawLandmark, strokeRoads, type Ctx2D } from './drawMap';
import type { MapView } from './mapView';

export interface PlacedPlace {
  readonly place: MapPlace;
  readonly x: number;
  readonly z: number;
}

let placed: { key: string; list: PlacedPlace[] } | null = null;

/** Map places in world metres for a world origin (cached). */
export function placesInWorld(origin: { lat: number; lon: number }): readonly PlacedPlace[] {
  const key = `${origin.lat},${origin.lon}`;
  if (placed?.key !== key) {
    const proj = makeProjection(origin);
    placed = { key, list: MAP_PLACES.map((place) => ({ place, ...proj.toLocal(place.lat, place.lon) })) };
  }
  return placed.list;
}

/** Applies the view transform (screen ← world) on top of the current context transform. */
export function applyView(ctx: Ctx2D, v: MapView): void {
  ctx.translate(v.width / 2, v.height / 2);
  ctx.rotate(v.rotation);
  ctx.scale(v.zoom, v.zoom);
  ctx.translate(-v.cx, -v.cz);
}

/**
 * Draws the map for a view: background, the whole-city base image, and (when zoomed in) crisp vector roads for
 * the visible area. The caller sets up the device-pixel transform and any clipping.
 */
export function drawMapView(ctx: Ctx2D, data: LoadedMap | null, v: MapView, vectorRoads: boolean): void {
  const out = MAP_STYLE.classColors[15] ?? [24, 31, 36];
  ctx.fillStyle = `rgb(${out[0]} ${out[1]} ${out[2]})`;
  ctx.fillRect(0, 0, v.width, v.height);
  if (!data) return;
  const m = data.map;
  ctx.save();
  applyView(ctx, v);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(data.image, m.minX, m.minZ, m.width * m.cell, m.height * m.cell);
  if (vectorRoads) {
    const r = Math.hypot(v.width, v.height) / 2 / v.zoom;
    strokeRoads(ctx, m, MAP_STYLE, data.roads.roadsIn(v.cx - r, v.cz - r, v.cx + r, v.cz + r), v.zoom, true);
  }
  ctx.restore();
}

/** Landmark marker size relative to a place blip. */
export const LANDMARK_SCALE = 1.6;

/** Place blips in screen space (no rotation of the dots themselves). */
export function drawPlaces(
  ctx: Ctx2D,
  places: readonly PlacedPlace[],
  toScreen: (x: number, z: number) => { sx: number; sy: number },
  radius: number,
  visible: (sx: number, sy: number) => boolean,
): void {
  for (const p of places) {
    const s = toScreen(p.x, p.z);
    if (!visible(s.sx, s.sy)) continue;
    if (p.place.landmark) drawLandmark(ctx, s.sx, s.sy, radius * LANDMARK_SCALE, PLACE_COLORS[p.place.kind]);
    else drawBlip(ctx, s.sx, s.sy, radius, PLACE_COLORS[p.place.kind]);
  }
}

/** Zoom (screen px per metre) from which a label shows: districts first, small streets only close in. */
export function labelMinZoom(label: MapLabel): number {
  if (label.kind === 'district') return label.rank === 1 ? 0.05 : 0.1;
  if (label.kind === 'place') return label.rank <= 2 ? 0.16 : 0.3;
  return [0, 0.12, 0.12, 0.25, 0.45][label.rank] ?? 0.45;
}

export type Box = { l: number; t: number; r: number; b: number };

/**
 * Street, district and place names (OSM, ADR-039) in screen space, most important first; a label that would overlap
 * one already drawn (or a landmark label in `taken`) is skipped, so the map never turns into a pile of text.
 */
export function drawLabels(
  ctx: Ctx2D,
  labels: readonly MapLabel[],
  toScreen: (x: number, z: number) => { sx: number; sy: number },
  zoom: number,
  lang: string,
  size: { w: number; h: number },
  taken: Box[],
): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgb(10 14 18 / 80%)';
  for (const label of labels) {
    if (zoom < labelMinZoom(label)) continue;
    const s = toScreen(label.x, label.z);
    if (s.sx < 0 || s.sy < 0 || s.sx > size.w || s.sy > size.h) continue;
    const text = labelText(label, lang);
    if (!text) continue;
    const district = label.kind === 'district';
    ctx.font = district
      ? '700 12px "Noto Sans Arabic", system-ui, sans-serif'
      : '500 11px "Noto Sans Arabic", system-ui, sans-serif';
    const half = ctx.measureText(text).width / 2 + 4;
    const box = { l: s.sx - half, t: s.sy - 9, r: s.sx + half, b: s.sy + 9 };
    if (taken.some((o) => box.l < o.r && o.l < box.r && box.t < o.b && o.t < box.b)) continue;
    taken.push(box);
    ctx.fillStyle = district ? 'rgb(226 165 58 / 90%)' : 'rgb(246 241 231 / 85%)';
    ctx.strokeText(text, s.sx, s.sy);
    ctx.fillText(text, s.sx, s.sy);
  }
}

const overlaps = (a: Box, list: readonly Box[]): boolean =>
  list.some((o) => a.l < o.r && o.l < a.r && a.t < o.b && o.t < a.b);

export interface PlacedLabel {
  readonly place: PlacedPlace;
  readonly text: string;
  readonly box: Box;
  /** Text anchor (left edge, vertical middle). */
  readonly x: number;
  readonly y: number;
}

/**
 * Where each landmark's name goes: beside its marker (reading side first, then the other side, below, above), in
 * list order, never over another landmark's marker or name; a name with no free spot is left out at this zoom.
 * `taken` gets every marker and placed name, so the street and district names drawn after give way to them.
 */
export function layoutLandmarkLabels(
  ctx: Ctx2D,
  places: readonly PlacedPlace[],
  toScreen: (x: number, z: number) => { sx: number; sy: number },
  label: (p: PlacedPlace) => string,
  rtl: boolean,
  markerPx: number,
  size: { w: number; h: number },
  taken: Box[],
): PlacedLabel[] {
  ctx.font = LANDMARK_FONT;
  const marks = places
    .filter((p) => p.place.landmark)
    .map((p) => ({ p, s: toScreen(p.x, p.z) }))
    .filter(({ s }) => s.sx > -40 && s.sy > -40 && s.sx < size.w + 40 && s.sy < size.h + 40);
  for (const { s } of marks)
    taken.push({ l: s.sx - markerPx, t: s.sy - markerPx, r: s.sx + markerPx, b: s.sy + markerPx });
  const out: PlacedLabel[] = [];
  const h = 16;
  const gap = markerPx + 4;
  for (const { p, s } of marks) {
    const text = label(p);
    const w = ctx.measureText(text).width;
    const right = { x: s.sx + gap, y: s.sy };
    const left = { x: s.sx - gap - w, y: s.sy };
    const tries = [
      ...(rtl ? [left, right] : [right, left]),
      { x: s.sx - w / 2, y: s.sy + gap + h / 2 - 2 },
      { x: s.sx - w / 2, y: s.sy - gap - h / 2 + 2 },
    ];
    for (const at of tries) {
      const box = { l: at.x - 3, t: at.y - h / 2, r: at.x + w + 3, b: at.y + h / 2 };
      if (box.l < 0 || box.t < 0 || box.r > size.w || box.b > size.h || overlaps(box, taken)) continue;
      taken.push(box);
      out.push({ place: p, text, box, x: at.x, y: at.y });
      break;
    }
  }
  return out;
}

export const LANDMARK_FONT = '700 13px "Noto Sans Arabic", system-ui, sans-serif';

/** Draws landmark names laid out by `layoutLandmarkLabels`. */
export function drawLandmarkLabels(ctx: Ctx2D, labels: readonly PlacedLabel[], rtl: boolean): void {
  ctx.font = LANDMARK_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.lineWidth = 3.5;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgb(10 14 18 / 90%)';
  ctx.fillStyle = '#fff4dc';
  for (const l of labels) {
    ctx.strokeText(l.text, l.x, l.y);
    ctx.fillText(l.text, l.x, l.y);
  }
  ctx.direction = 'ltr';
}
