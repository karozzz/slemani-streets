import { SEARCH_CIRCLE } from '../../../content/searchCircle';
import { liveSearch } from '../../../game/features/modules/searchCircle';
import { clampToCircle, worldToScreen, type MapView } from '../../map/mapView';
import type { MapOverlay } from '../../map/overlays';

/** Where the ring lands on screen: centre, radius in px, and whether it was pinned to the radar's rim. */
export interface RingOnScreen {
  readonly sx: number;
  readonly sy: number;
  readonly r: number;
  readonly pinned: boolean;
}

/**
 * World circle → screen. `zoom` is px per metre, so the radius is `radius × zoom` (never below `minPx`). On the
 * radar (`rimPx` finite) a ring that lies wholly outside is pinned to the rim as a small marker toward it.
 */
export function ringOnScreen(
  view: MapView,
  x: number,
  z: number,
  radius: number,
  rimPx: number,
  minPx: number,
): RingOnScreen {
  const c = worldToScreen(view, x, z);
  const r = Math.max(minPx, radius * view.zoom);
  if (!Number.isFinite(rimPx)) return { sx: c.sx, sy: c.sy, r, pinned: false };
  const cx = view.width / 2;
  const cy = view.height / 2;
  if (Math.hypot(c.sx - cx, c.sy - cy) - r < rimPx) return { sx: c.sx, sy: c.sy, r, pinned: false };
  const pin = clampToCircle(c.sx, c.sy, cx, cy, rimPx - minPx - 2);
  return { sx: pin.sx, sy: pin.sy, r: minPx, pinned: true };
}

export const overlay: MapOverlay = {
  id: 'searchCircle',
  order: 10,
  draw(f) {
    if (!liveSearch.searching) return false;
    const s = SEARCH_CIRCLE;
    const ring = ringOnScreen(f.view, liveSearch.x, liveSearch.z, liveSearch.radius, f.rimPx, s.minRadiusPx);
    const pulse = f.reducedMotion ? 1 : 0.75 + 0.25 * Math.sin((f.now / 1000 / s.pulseSeconds) * Math.PI * 2);
    const ctx = f.ctx;
    ctx.beginPath();
    ctx.arc(ring.sx, ring.sy, ring.r, 0, Math.PI * 2);
    ctx.globalAlpha = s.fillAlpha * (ring.pinned ? 3 : 1);
    ctx.fillStyle = s.color;
    ctx.fill();
    ctx.globalAlpha = pulse;
    ctx.lineWidth = f.surface === 'radar' ? s.lineRadarPx : s.lineMapPx;
    ctx.setLineDash(ring.pinned ? [] : [s.dashPx, s.dashPx * 0.6]);
    ctx.strokeStyle = s.color;
    ctx.stroke();
    return true;
  },
};
