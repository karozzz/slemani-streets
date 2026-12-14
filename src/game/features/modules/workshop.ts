import {
  BoxGeometry,
  BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  RingGeometry,
  type BufferGeometry,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createStore } from 'zustand/vanilla';
import { STOCK_MODS, WORKSHOP, type CarMods } from '../../../content/workshop';
import type { FeatureCar } from '../../vehicles/featureCar';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import { modsQuote, repairPrice, resprayQuote } from '../workshopRules';

/** What the workshop dialog shows; written by the module on changes only. */
export interface WorkshopView {
  open: boolean;
  condition: number;
  /** The livery on the car (paid for) and the one shown while browsing. */
  livery: string;
  preview: string;
  classLiveries: readonly string[];
  /** Extras fitted (paid for) and the set shown while browsing the wheels, tint and plate tabs. */
  mods: CarMods;
  modsPreview: CarMods;
  heatLevel: number;
  searching: boolean;
  level: number;
  note: 'repaired' | 'resprayed' | 'fitted' | 'poor' | 'locked' | 'seen' | null;
}

export const workshopView = createStore<WorkshopView>(() => ({
  open: false,
  condition: 100,
  livery: '',
  preview: '',
  classLiveries: [],
  mods: STOCK_MODS,
  modsPreview: STOCK_MODS,
  heatLevel: 0,
  searching: false,
  level: 1,
  note: null,
}));

/** The dialog's buttons (registered by the module while bound; no-ops until then). */
export const workshopCommands = {
  preview: (_id: string): void => undefined,
  repair: (): void => undefined,
  respray: (_id: string): void => undefined,
  previewMods: (_patch: Partial<CarMods>): void => undefined,
  fit: (): void => undefined,
  close: (): void => undefined,
};

const PLACE_KIND = 'workshop';
const RING_COLOR: readonly [number, number, number] = [0.95, 0.72, 0.12];
const POST_COLOR: readonly [number, number, number] = [0.35, 0.36, 0.38];
const BOARD_COLOR: readonly [number, number, number] = [0.1, 0.3, 0.55];
const GLYPH_COLOR: readonly [number, number, number] = [0.95, 0.95, 0.92];

function painted(g: BufferGeometry, c: readonly [number, number, number]): BufferGeometry {
  const n = g.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set(c, i * 3);
  g.setAttribute('color', new BufferAttribute(col, 3));
  return g;
}

/**
 * One merged marker for every yard (one draw call): a painted ring on the bay and a post with a blue board showing a
 * white wrench. No words and no brand on the sign (CULTURE: generic, original).
 */
function markerGeometry(bays: ReadonlyArray<{ x: number; y: number; z: number }>): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const r = WORKSHOP.bayRadiusM * 0.6;
  for (const b of bays) {
    const ring = new RingGeometry(r - 0.2, r, 40).rotateX(-Math.PI / 2).translate(b.x, b.y + 0.04, b.z);
    parts.push(painted(ring.toNonIndexed(), RING_COLOR));
    const sx = b.x + r + 0.6;
    parts.push(painted(new BoxGeometry(0.1, 2.6, 0.1).translate(sx, b.y + 1.3, b.z).toNonIndexed(), POST_COLOR));
    parts.push(painted(new BoxGeometry(0.06, 0.8, 1.1).translate(sx, b.y + 2.6, b.z).toNonIndexed(), BOARD_COLOR));
    // The wrench: a handle across the board and an open jaw at one end, on both faces.
    for (const side of [-1, 1]) {
      const fx = sx + side * 0.035;
      parts.push(
        painted(
          new BoxGeometry(0.01, 0.09, 0.62)
            .rotateX(0.6)
            .translate(fx, b.y + 2.6, b.z)
            .toNonIndexed(),
          GLYPH_COLOR,
        ),
      );
      for (const dz of [-0.07, 0.07]) {
        parts.push(
          painted(
            new BoxGeometry(0.01, 0.16, 0.06).translate(fx, b.y + 2.83, b.z - 0.2 + dz).toNonIndexed(),
            GLYPH_COLOR,
          ),
        );
      }
    }
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/**
 * Backlog G10: two mechanic's yards. Stop your car on the bay and use the place (B, D-pad down, the context button):
 * repair at 60 IQD a point (at least 1,000) and respray in eight colours, previewed on the car. Wanted but unseen, a
 * respray costs double and loses the police; seen, the mechanic refuses. The car is held while the dialog is open.
 */
export default function createWorkshop(): FeatureModule {
  let host: ModuleHost | null = null;
  let bays: Array<{ x: number; z: number; y: number | null }> = [];
  let marker: Mesh | null = null;
  let held: FeatureCar | null = null;

  const set = (patch: Partial<WorkshopView>): void => workshopView.setState(patch);
  const removeMarker = (): void => {
    if (!marker) return;
    marker.removeFromParent();
    marker.geometry.dispose();
    (marker.material as MeshStandardMaterial).dispose();
    marker = null;
  };
  const bayOf = (x: number, z: number): number =>
    bays.findIndex((b) => Math.hypot(b.x - x, b.z - z) < WORKSHOP.bayRadiusM);
  /** The player's car standing on a bay (in it or right beside it), or null. */
  const carOnBay = (mode: string, x: number, z: number): FeatureCar | null => {
    const c = host?.car() ?? null;
    if (!host || !c || !c.stopped) return null;
    const p = c.renderPos;
    if (bayOf(p.x, p.z) < 0 || host.quietAt(p.x, p.z)) return null;
    if (mode === 'drive') return c;
    return mode === 'foot' && Math.hypot(p.x - x, p.z - z) < 4 ? c : null;
  };
  const close = (): void => {
    if (held) {
      // Cancel: whatever was only previewed goes back to what is paid for.
      held.setLivery(workshopView.getState().livery);
      held.setMods(workshopView.getState().mods);
      held.holds.delete('workshop');
    }
    held = null;
    set({ open: false, note: null });
  };
  const refresh = (): void => {
    if (!host || !held) return;
    const heat = host.heat();
    const s = workshopView.getState();
    const condition = Math.round(held.condition);
    const level = host.level();
    if (
      s.condition !== condition ||
      s.heatLevel !== heat.level ||
      s.searching !== heat.searching ||
      s.level !== level
    ) {
      set({ condition, heatLevel: heat.level, searching: heat.searching, level });
    }
  };

  const workshop: FeatureModule = {
    id: 'workshop',
    placeWhileDrivingOrWanted: true,
    bind(h) {
      host = h;
      removeMarker();
      bays = WORKSHOP.yards.map((y) => ({ ...h.toWorld(y.lat, y.lon), y: null }));
      workshopCommands.preview = (id) => {
        if (held?.setLivery(id)) set({ preview: id, note: null });
      };
      workshopCommands.repair = () => {
        if (!host || !held) return;
        const price = repairPrice(held.condition);
        if (price <= 0) return;
        if (!host.spend(price)) {
          set({ note: 'poor' });
          return;
        }
        held.repair();
        host.record('repairs', 1);
        host.sound('coin');
        host.saveNow();
        set({ note: 'repaired' });
        refresh();
      };
      workshopCommands.respray = (id) => {
        if (!host || !held) return;
        const quote = resprayQuote(host.heat());
        if (quote.refused) {
          set({ note: 'seen' });
          return;
        }
        if (id === workshopView.getState().livery || !held.cls.liveries.some((l) => l.id === id)) return;
        if (!host.spend(quote.price)) {
          set({ note: 'poor' });
          return;
        }
        // The quote was checked this instant; if the police saw the player in between, the money goes back.
        if (quote.clearsHeat && !host.clearHeatIfUnseen()) {
          host.addCash(quote.price);
          set({ note: 'seen' });
          return;
        }
        held.setLivery(id);
        host.record('resprays', 1);
        host.sound('coin');
        // The view first: a save while the dialog is open keeps what the view says is paid for.
        set({ livery: id, preview: id, note: 'resprayed' });
        host.saveNow();
        refresh();
      };
      workshopCommands.previewMods = (patch) => {
        if (!held) return;
        const next = { ...workshopView.getState().modsPreview, ...patch };
        held.setMods(next);
        set({ modsPreview: next, note: null });
      };
      workshopCommands.fit = () => {
        if (!host || !held) return;
        const s = workshopView.getState();
        const quote = modsQuote(s.mods, s.modsPreview, host.level());
        if (!quote.changed) return;
        if (quote.locked) {
          set({ note: 'locked' });
          return;
        }
        if (!host.spend(quote.price)) {
          set({ note: 'poor' });
          return;
        }
        held.setMods(s.modsPreview);
        host.record('fitted', 1);
        host.sound('coin');
        set({ mods: held.mods, modsPreview: held.mods, note: 'fitted' });
        host.saveNow();
      };
      workshopCommands.close = close;
    },
    step() {
      if (!host) return;
      // Each yard's marker appears once its ground has streamed in (the merged mesh is rebuilt then: rare).
      let added = false;
      for (const b of bays) {
        if (b.y !== null || !host.settled(b.x, b.z)) continue;
        b.y = host.pavement(b.x, b.z, 30)?.y ?? Number.NaN;
        added = true;
      }
      if (added) {
        const ready = bays.filter((b): b is { x: number; z: number; y: number } => Number.isFinite(b.y));
        if (ready.length > 0) {
          removeMarker();
          marker = new Mesh(markerGeometry(ready), new MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }));
          marker.name = 'workshopMarkers';
          host.root.add(marker);
        }
      }
      if (held) {
        // The car went (taken, a mission, the reset key) or the player walked off: the dialog closes with the paint
        // as paid for.
        const p = host.player();
        if (carOnBay(p.mode, p.x, p.z) !== held) close();
        else refresh();
      }
    },
    place(w) {
      if (workshopView.getState().open || w.knockedOut || w.travelling) return null;
      return carOnBay(w.mode, w.x, w.z) ? { kind: PLACE_KIND, labelKey: 'workshop.invite' } : null;
    },
    usePlace(kind) {
      if (kind !== PLACE_KIND || !host) return;
      const p = host.player();
      const c = carOnBay(p.mode, p.x, p.z);
      if (!c) return;
      held = c;
      c.holds.add('workshop');
      set({
        open: true,
        livery: c.liveryId,
        preview: c.liveryId,
        classLiveries: c.cls.liveries.map((l) => l.id),
        mods: c.mods,
        modsPreview: c.mods,
        note: null,
      });
      refresh();
    },
    blips(out) {
      for (const b of bays) out.push({ x: b.x, z: b.z, color: '#2f6fb5', shape: 'square' });
    },
    sync: close,
    dispose() {
      close();
      removeMarker();
      host = null;
    },
  };
  return workshop;
}
