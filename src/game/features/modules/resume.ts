import { ResumePointSchema, resumeStart, worthWriting, type ResumePoint } from '../../state/ResumePoint';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';

const round = (v: number, step: number): number => Math.round(v / step) * step;

/**
 * Backlog G04: Continue puts the player back where they stopped, at the same hour, with the health they had. The
 * spot is the last one seen while playing outdoors (never during fast travel, a knockout, a room or fly mode); it is
 * written into the save slice just before each save, the page-hide save included.
 */
export default function createResume(): FeatureModule<ResumePoint> {
  let host: ModuleHost<ResumePoint> | null = null;
  let seen = false;
  const live = { x: 0, z: 0, yaw: 0, mode: 'foot' as 'foot' | 'drive', hour: 12 };
  return {
    id: 'resume',
    save: { schema: ResumePointSchema, initial: null },
    bind(h) {
      host = h;
    },
    step(_dt, w) {
      if (w.travelling || w.knockedOut || w.indoors || w.mode === 'fly') return;
      live.x = w.x;
      live.z = w.z;
      live.yaw = w.yaw;
      live.mode = w.mode;
      live.hour = w.hour;
      seen = true;
    },
    flush() {
      if (!host || !seen) return;
      const n = host.needs();
      const next = {
        x: round(live.x, 0.1),
        z: round(live.z, 0.1),
        yaw: round(live.yaw, 0.01),
        mode: live.mode,
        hour: round(live.hour, 0.01),
        health: Math.round(n.health),
        armor: Math.round(n.armor),
      };
      if (worthWriting(host.slice(), next)) host.setSlice(next);
    },
    startPoint() {
      return host ? resumeStart(host.slice(), host.inCity) : null;
    },
    sync() {
      // The new save has its own point; the spot seen so far belonged to the old one.
      seen = false;
    },
    dispose() {
      host = null;
    },
  };
}
