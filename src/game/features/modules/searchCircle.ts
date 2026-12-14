import { createStore } from 'zustand/vanilla';
import { SEARCH_CIRCLE } from '../../../content/searchCircle';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';

/** The police search area for the radar and map overlay (written every step, like `livePose`; not store state). */
export const liveSearch = { searching: false, x: 0, z: 0, radius: 0, progress: 0, outside: false };

/** The one-time "Leave the circle" tip (HUD slot). */
export const searchTip = createStore<{ visible: boolean }>(() => ({ visible: false }));

/** Found key that remembers the tip was shown (once per profile). */
export const SEARCH_TIP_KEY = 'tip:search_circle';

/** Backlog G02: publishes the heat's search circle and escape progress, and shows the tip the first time. */
export default function createSearchCircle(): FeatureModule {
  let host: ModuleHost | null = null;
  let tipLeft = 0;
  const hideTip = (): void => {
    tipLeft = 0;
    if (searchTip.getState().visible) searchTip.setState({ visible: false });
  };
  return {
    id: 'searchCircle',
    bind(h) {
      host = h;
      liveSearch.searching = false;
      hideTip();
    },
    step(dt, w) {
      if (!host) return;
      const heat = host.heat();
      const area = heat.searching ? heat.area : null;
      liveSearch.searching = area !== null;
      if (area) {
        liveSearch.x = area.x;
        liveSearch.z = area.z;
        liveSearch.radius = area.radius;
        liveSearch.progress = heat.escapeProgress;
        liveSearch.outside = Math.hypot(w.x - area.x, w.z - area.z) > area.radius;
      }
      if (tipLeft > 0) {
        tipLeft -= dt;
        if (tipLeft <= 0 || !area) hideTip();
      } else if (area && host.markFound(SEARCH_TIP_KEY)) {
        tipLeft = SEARCH_CIRCLE.tipSeconds;
        searchTip.setState({ visible: true });
      }
    },
    sync: hideTip,
    dispose() {
      liveSearch.searching = false;
      hideTip();
    },
  };
}
