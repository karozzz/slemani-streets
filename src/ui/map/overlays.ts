import { liveFeatureBlips } from '../../game/features/featureStore';
import type { BlipShape } from '../../game/features/module';
import type { Ctx2D } from './drawMap';
import { worldToScreen, type MapView } from './mapView';

/** Which map draws: the round radar (turns with the camera, clipped to its circle) or the full-screen map. */
export type MapSurface = 'radar' | 'map';

export interface OverlayFrame {
  readonly ctx: Ctx2D;
  readonly surface: MapSurface;
  readonly view: MapView;
  /** The radar's radius in px (its centre is the view centre); Infinity on the full map. */
  readonly rimPx: number;
  /** `performance.now()` of this frame (for motion); `reducedMotion` asks for none. */
  readonly now: number;
  readonly reducedMotion: boolean;
}

/**
 * A feature's drawing on the radar and the map (seams S0): `src/ui/features/<id>/overlay.ts` exports `overlay`.
 * `draw` returns true when it drew something (the radar lists those ids in `data-overlays` for probes).
 */
export interface MapOverlay {
  readonly id: string;
  /** Lower draws first (under): areas < 50, icons ≥ 50. The feature blips draw at 50. */
  readonly order: number;
  draw(frame: OverlayFrame): boolean;
}

/** Feature module blips (`FeatureModule.blips`), drawn with a dark rim; shape and colour together. */
export function drawShapeBlip(ctx: Ctx2D, x: number, y: number, r: number, color: string, shape: BlipShape): void {
  ctx.beginPath();
  if (shape === 'square') ctx.rect(x - r, y - r, r * 2, r * 2);
  else if (shape === 'diamond') {
    ctx.moveTo(x, y - r * 1.25);
    ctx.lineTo(x + r * 1.25, y);
    ctx.lineTo(x, y + r * 1.25);
    ctx.lineTo(x - r * 1.25, y);
    ctx.closePath();
  } else ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(1, r * 0.35);
  ctx.strokeStyle = 'rgb(10 14 18 / 80%)';
  if (shape === 'ring') {
    ctx.stroke();
    ctx.lineWidth = Math.max(1.5, r * 0.45);
    ctx.strokeStyle = color;
    ctx.stroke();
    return;
  }
  ctx.fillStyle = color;
  ctx.fill();
  ctx.stroke();
}

const blipOverlay: MapOverlay = {
  id: 'featureBlips',
  order: 50,
  draw(f) {
    const r = f.surface === 'radar' ? 4 : 6;
    let drew = false;
    for (const b of liveFeatureBlips) {
      const s = worldToScreen(f.view, b.x, b.z);
      const off =
        f.surface === 'radar'
          ? Math.hypot(s.sx - f.view.width / 2, s.sy - f.view.height / 2) > f.rimPx - 6
          : s.sx < -10 || s.sy < -10 || s.sx > f.view.width + 10 || s.sy > f.view.height + 10;
      if (off) continue;
      drawShapeBlip(f.ctx, s.sx, s.sy, r, b.color, b.shape);
      drew = true;
    }
    return drew;
  },
};

const found = import.meta.glob<{ overlay: MapOverlay }>('../features/*/overlay.ts', { eager: true });

/** Every overlay in draw order: the feature blips plus one per feature folder that has an `overlay.ts`. */
export const MAP_OVERLAYS: readonly MapOverlay[] = [blipOverlay, ...Object.values(found).map((m) => m.overlay)].sort(
  (a, b) => a.order - b.order,
);

/** Draws every overlay; returns the ids of those that drew something (space separated, for `data-overlays`). */
export function drawOverlays(frame: OverlayFrame, overlays: readonly MapOverlay[] = MAP_OVERLAYS): string {
  let ids = '';
  for (const o of overlays) {
    frame.ctx.save();
    const drew = o.draw(frame);
    frame.ctx.restore();
    if (drew) ids = ids ? `${ids} ${o.id}` : o.id;
  }
  return ids;
}
