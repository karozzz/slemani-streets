import type { MapStyle } from '../../content/map';
import type { CityMap } from '../../engine/streaming/MapFormat';

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Colours the map raster: class colour × hillshade brightness. */
export function rasterToRgba(map: CityMap, style: MapStyle): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(map.width * map.height * 4));
  const shade = new Float32Array(16);
  for (let i = 0; i < 16; i++) shade[i] = style.shadeMin + ((style.shadeMax - style.shadeMin) * i) / 15;
  for (let i = 0; i < map.raster.length; i++) {
    const v = map.raster[i] ?? 0;
    const cls = v & 15;
    const k = cls === 15 ? 0.8 + 0.2 * (shade[v >> 4] ?? 1) : (shade[v >> 4] ?? 1);
    const c = style.classColors[cls] ?? [0, 0, 0];
    out[i * 4] = c[0] * k;
    out[i * 4 + 1] = c[1] * k;
    out[i * 4 + 2] = c[2] * k;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/**
 * Strokes roads; the context must already map world metres to the target (`pxPerM` screen pixels per metre).
 * Roads are drawn per class so major roads end up on top; `casing` adds a dark outline first.
 */
export function strokeRoads(
  ctx: Ctx2D,
  map: CityMap,
  style: MapStyle,
  roads: readonly number[],
  pxPerM: number,
  casing: boolean,
  minPxScale = 1,
): void {
  const byClass: number[][] = style.roads.map(() => []);
  for (const i of roads) {
    const r = map.roads[i];
    if (r) byClass[Math.min(7, r.cls)]?.push(i);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const path = (list: readonly number[]): void => {
    ctx.beginPath();
    for (const i of list) {
      const r = map.roads[i];
      if (!r || r.pointCount < 2) continue;
      const o = r.pointStart * 2;
      ctx.moveTo(map.points[o] ?? 0, map.points[o + 1] ?? 0);
      for (let k = 1; k < r.pointCount; k++) ctx.lineTo(map.points[o + k * 2] ?? 0, map.points[o + k * 2 + 1] ?? 0);
    }
  };
  const width = (cls: number, list: readonly number[]): number => {
    const r = map.roads[list[0] ?? 0];
    const metres = r ? r.width : 6;
    return Math.max(metres * 0.9, ((style.roads[cls]?.minPx ?? 1) * minPxScale) / pxPerM);
  };
  if (casing) {
    ctx.strokeStyle = style.roadCasing;
    for (let cls = 7; cls >= 0; cls--) {
      const list = byClass[cls] ?? [];
      if (list.length === 0) continue;
      path(list);
      ctx.lineWidth = width(cls, list) + 2 / pxPerM;
      ctx.stroke();
    }
  }
  for (let cls = 7; cls >= 0; cls--) {
    const list = byClass[cls] ?? [];
    if (list.length === 0) continue;
    path(list);
    ctx.strokeStyle = style.roads[cls]?.color ?? '#ccc';
    ctx.lineWidth = width(cls, list);
    ctx.stroke();
  }
}

/** The whole-city base image (1 pixel per raster cell): coloured raster plus every road. */
export function paintBase(ctx: Ctx2D, map: CityMap, style: MapStyle): void {
  ctx.putImageData(new ImageData(rasterToRgba(map, style), map.width, map.height), 0, 0);
  ctx.save();
  ctx.scale(1 / map.cell, 1 / map.cell);
  ctx.translate(-map.minX, -map.minZ);
  strokeRoads(
    ctx,
    map,
    style,
    map.roads.map((_, i) => i),
    1 / map.cell,
    false,
    0.45,
  );
  ctx.restore();
}

/** Player arrow at the origin of the current transform, pointing up (−Y). */
export function drawPlayerArrow(ctx: Ctx2D, size: number, fill: string): void {
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.72, size * 0.8);
  ctx.lineTo(0, size * 0.38);
  ctx.lineTo(-size * 0.72, size * 0.8);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.strokeStyle = 'rgb(10 14 18 / 85%)';
  ctx.lineWidth = Math.max(1.5, size * 0.18);
  ctx.stroke();
  ctx.fill();
}

/** Waypoint pin: a ring with a dot. */
export function drawWaypoint(ctx: Ctx2D, x: number, y: number, r: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, r * 0.3);
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.35, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
}

/** Place blip: a coloured dot with a dark rim. */
export function drawBlip(ctx: Ctx2D, x: number, y: number, r: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.35);
  ctx.strokeStyle = 'rgb(10 14 18 / 80%)';
  ctx.stroke();
}

/** Landmark marker: a diamond in the place colour with a white rim and centre, larger than a place blip. */
export function drawLandmark(ctx: Ctx2D, x: number, y: number, r: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, r * 0.22);
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.28, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
}
