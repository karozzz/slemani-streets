import { livePursuit } from '../../../game/features/policeCars';
import { worldToScreen } from '../../map/mapView';
import type { MapOverlay } from '../../map/overlays';

const FILL = '#1f8a93';
const RIM = 'rgb(10 14 18 / 85%)';
const LIGHT = '#ffffff';

/**
 * Patrol cars on the radar and the map (G14): a chevron pointing where the car drives, a bar for a roadblock car. Shape,
 * not colour alone, tells them from feature blips; a white pip on cars with the siren on blinks unless reduced motion.
 */
export const overlay: MapOverlay = {
  id: 'policeCars',
  order: 60,
  draw(f) {
    const ctx = f.ctx;
    const r = f.surface === 'radar' ? 6 : 8;
    const blink = f.reducedMotion || Math.floor(f.now / 250) % 2 === 0;
    let drew = false;
    for (let i = 0; i < livePursuit.count; i++) {
      const c = livePursuit.cars[i];
      if (!c) continue;
      const s = worldToScreen(f.view, c.x, c.z);
      const off =
        f.surface === 'radar'
          ? Math.hypot(s.sx - f.view.width / 2, s.sy - f.view.height / 2) > f.rimPx - r
          : s.sx < -r || s.sy < -r || s.sx > f.view.width + r || s.sy > f.view.height + r;
      if (off) continue;
      // Screen direction of travel (the radar turns with the camera, so map it through the view).
      const a = worldToScreen(f.view, c.x + c.dx * 10, c.z + c.dz * 10);
      const ang = Math.atan2(a.sy - s.sy, a.sx - s.sx);
      ctx.save();
      ctx.translate(s.sx, s.sy);
      ctx.rotate(ang);
      ctx.beginPath();
      if (c.block) ctx.rect(-r * 0.45, -r, r * 0.9, r * 2);
      else {
        ctx.moveTo(r, 0);
        ctx.lineTo(-r * 0.8, r * 0.75);
        ctx.lineTo(-r * 0.35, 0);
        ctx.lineTo(-r * 0.8, -r * 0.75);
        ctx.closePath();
      }
      ctx.fillStyle = FILL;
      ctx.lineWidth = 2;
      ctx.strokeStyle = RIM;
      ctx.fill();
      ctx.stroke();
      if (c.siren && blink) {
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
        ctx.fillStyle = LIGHT;
        ctx.fill();
      }
      ctx.restore();
      drew = true;
    }
    return drew;
  },
};
