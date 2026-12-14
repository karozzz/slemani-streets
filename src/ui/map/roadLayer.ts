import { MAP_STYLE } from '../../content/map';
import { livePalette } from '../../game/a11y';
import type { LoadedMap } from './cityMap';
import type { Ctx2D } from './drawMap';
import type { MapView } from './mapView';
import { drawMapView } from './renderMap';

/** What a cached north-up map layer was made for. */
export interface LayerSpec {
  /** World point at the layer's centre. */
  readonly cx: number;
  readonly cz: number;
  /** Layer pixels (CSS) per metre. */
  readonly zoom: number;
  /** Layer side in CSS pixels. */
  readonly size: number;
  /** Device pixel ratio the bitmap was made at. */
  readonly dpr: number;
}

export interface LayerStyle {
  readonly zoomStep: number;
  readonly margin: number;
  readonly hold: number;
}

/** The layer zoom a view zoom belongs to: the nearest power of `step`. */
export function layerZoomFor(zoom: number, step: number): number {
  return step ** Math.round(Math.log(zoom) / Math.log(step));
}

/** World radius that a view of `v`'s size shows at `zoom` (the corners of its square). */
function viewRadius(v: MapView, zoom: number): number {
  return Math.hypot(v.width, v.height) / 2 / zoom;
}

/** A layer for `v`: centred on it, at the zoom step of `v.zoom`, wide enough to pan `margin` times the view radius. */
export function specFor(v: MapView, dpr: number, style: LayerStyle): LayerSpec {
  const zoom = layerZoomFor(v.zoom, style.zoomStep);
  const half = viewRadius(v, zoom) * style.margin;
  return { cx: v.cx, cz: v.cz, zoom, size: Math.ceil(half * 2 * zoom), dpr };
}

/**
 * Whether `layer` can still draw `v`: same device ratio, a zoom within `hold` steps of the layer's, and the whole view
 * (as a circle of its corner radius, so it holds at any rotation) inside the layer.
 */
export function layerServes(layer: LayerSpec | null, v: MapView, dpr: number, style: LayerStyle): boolean {
  if (!layer || layer.dpr !== dpr) return false;
  if (Math.abs(Math.log(v.zoom / layer.zoom)) > style.hold * Math.log(style.zoomStep)) return false;
  const half = layer.size / 2 / layer.zoom;
  const offset = Math.max(Math.abs(v.cx - layer.cx), Math.abs(v.cz - layer.cz));
  return offset + viewRadius(v, v.zoom) <= half;
}

type LayerCanvas = HTMLCanvasElement | OffscreenCanvas;

function makeCanvas(): LayerCanvas {
  return typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1);
}

/**
 * The minimap's map under the player: the base image and roads drawn once into a north-up bitmap and turned with the
 * camera each frame, instead of stroking every road in range 20 times a second.
 */
export class RoadLayer {
  private readonly canvas = makeCanvas();
  private spec: LayerSpec | null = null;
  private data: LoadedMap | null = null;
  private palette = livePalette.version;
  /** Layers drawn so far (a test and profiling aid). */
  rebuilds = 0;

  constructor(private readonly style: LayerStyle = MAP_STYLE.minimapLayer) {}

  /** Draws the map for `v` into `ctx`, whose transform maps view CSS pixels to the device. */
  draw(ctx: Ctx2D, data: LoadedMap, v: MapView, dpr: number): void {
    if (data !== this.data || this.palette !== livePalette.version || !layerServes(this.spec, v, dpr, this.style))
      this.rebuild(data, v, dpr);
    const layer = this.spec;
    if (!layer) return;
    const k = v.zoom / layer.zoom;
    ctx.save();
    ctx.translate(v.width / 2, v.height / 2);
    ctx.rotate(v.rotation);
    ctx.translate((layer.cx - v.cx) * v.zoom, (layer.cz - v.cz) * v.zoom);
    ctx.scale(k, k);
    ctx.translate(-layer.size / 2, -layer.size / 2);
    ctx.drawImage(this.canvas, 0, 0, layer.size, layer.size);
    ctx.restore();
  }

  private rebuild(data: LoadedMap, v: MapView, dpr: number): void {
    this.palette = livePalette.version;
    const spec = specFor(v, dpr, this.style);
    const px = Math.round(spec.size * dpr);
    // Resizing reallocates the backing store, so only do it when the size changes; otherwise clear.
    const resize = this.canvas.width !== px || this.canvas.height !== px;
    if (resize) {
      this.canvas.width = px;
      this.canvas.height = px;
    }
    const ctx = this.canvas.getContext('2d') as Ctx2D | null;
    if (!ctx) {
      this.spec = null;
      return;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!resize) ctx.clearRect(0, 0, px, px);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMapView(
      ctx,
      data,
      { cx: spec.cx, cz: spec.cz, zoom: spec.zoom, rotation: 0, width: spec.size, height: spec.size },
      true,
    );
    this.data = data;
    this.spec = spec;
    this.rebuilds++;
  }
}
