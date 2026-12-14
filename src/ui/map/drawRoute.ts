import type { ActiveRoute } from './RoutePlanner';
import type { MapView } from './mapView';

/** Strokes the part of the route still ahead of the player as a rounded line (no per-frame allocation). */
export function drawRoute(
  ctx: CanvasRenderingContext2D,
  route: ActiveRoute,
  view: MapView,
  fromX: number,
  fromZ: number,
  color: string,
  widthPx: number,
  alpha: number,
): void {
  const c = Math.cos(view.rotation);
  const s = Math.sin(view.rotation);
  const hx = view.width / 2;
  const hy = view.height / 2;
  const n = route.points.length / 2;
  ctx.save();
  ctx.beginPath();
  for (let i = route.first - 1; i < n; i++) {
    const x = i < route.first ? fromX : (route.points[i * 2] ?? 0);
    const z = i < route.first ? fromZ : (route.points[i * 2 + 1] ?? 0);
    const dx = (x - view.cx) * view.zoom;
    const dz = (z - view.cz) * view.zoom;
    const sx = hx + dx * c - dz * s;
    const sy = hy + dx * s + dz * c;
    if (i === route.first - 1) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = alpha;
  ctx.lineWidth = widthPx + 3;
  ctx.strokeStyle = 'rgb(10 14 18 / 80%)';
  ctx.stroke();
  ctx.lineWidth = widthPx;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.restore();
}
