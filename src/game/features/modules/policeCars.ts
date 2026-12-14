import { createStore } from 'zustand/vanilla';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import { livePursuit, resetPursuit } from '../policeCars';

/** A patrol car with its siren on is this close: the HUD says so (screen readers) and the tip may show. */
const NEAR_M = 120;
const TIP_SECONDS = 6;
/** Found key that remembers the "Break their line of sight" tip was shown (once per profile). */
export const POLICE_CAR_TIP_KEY = 'tip:police_cars';

/** The HUD slot's state; written only when it changes. */
export const policeCarsHud = createStore<{ near: boolean; tip: boolean }>(() => ({ near: false, tip: false }));

/**
 * Backlog G14: the patrol cars live in `TrafficSystem` and answer the heat through `livePursuit`. This module lends
 * them the quiet-zone test (without it no car is ever placed) and shows the "police car near" status and, the first
 * time, the tip to break their line of sight.
 */
export default function createPoliceCars(): FeatureModule {
  let host: ModuleHost | null = null;
  let tipLeft = 0;
  const set = (near: boolean, tip: boolean): void => {
    const s = policeCarsHud.getState();
    if (s.near !== near || s.tip !== tip) policeCarsHud.setState({ near, tip });
  };
  return {
    id: 'policeCars',
    bind(h) {
      host = h;
      livePursuit.quietAt = (x, z) => h.quietAt(x, z);
      resetPursuit();
      tipLeft = 0;
      set(false, false);
    },
    step(dt) {
      if (!host) return;
      const near = livePursuit.nearest < NEAR_M;
      if (tipLeft > 0) tipLeft = Math.max(0, tipLeft - dt);
      else if (near && host.markFound(POLICE_CAR_TIP_KEY)) tipLeft = TIP_SECONDS;
      set(near, tipLeft > 0);
    },
    sync() {
      tipLeft = 0;
      set(false, false);
    },
    dispose() {
      livePursuit.quietAt = null;
      host = null;
      set(false, false);
    },
  };
}
