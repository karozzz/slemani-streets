export const PAUSE_TABS = ['game', 'progress', 'display', 'sound', 'controls'] as const;
export type PauseTab = (typeof PAUSE_TABS)[number];

import type { KeyAction } from '../../engine/input/bindings';

export interface KeyBinding {
  /** Key cap labels for fixed keys; names of keys stay Latin in every language. Ignored when `bind` is set. */
  readonly keys: readonly string[];
  /** Rebindable: the caps come from the player's bindings and the row gets a rebind button. */
  readonly bind?: KeyAction;
  /** Translation key suffix under `controls.action.`. */
  readonly action: string;
}

export interface KeyGroup {
  readonly id: 'foot' | 'drive' | 'general';
  readonly rows: readonly KeyBinding[];
}

export const KEY_GROUPS: readonly KeyGroup[] = [
  {
    id: 'foot',
    rows: [
      { keys: [], action: 'forward', bind: 'forward' },
      { keys: [], action: 'back', bind: 'back' },
      { keys: [], action: 'left', bind: 'left' },
      { keys: [], action: 'right', bind: 'right' },
      { keys: [], action: 'sprint', bind: 'sprint' },
      { keys: [], action: 'walk', bind: 'walk' },
      { keys: [], action: 'jump', bind: 'jump' },
      { keys: ['RMB'], action: 'aim' },
      { keys: ['LMB'], action: 'fire' },
      { keys: [], action: 'reload', bind: 'reload' },
      { keys: [], action: 'fists', bind: 'fists' },
      { keys: [], action: 'crouch', bind: 'crouch' },
      { keys: ['1', '–', '4'], action: 'weapons' },
      { keys: ['Tab'], action: 'weaponWheel' },
      { keys: [], action: 'view', bind: 'view' },
      { keys: [], action: 'interact', bind: 'interact' },
      { keys: [], action: 'enterPlace', bind: 'usePlace' },
      { keys: [], action: 'list', bind: 'list' },
    ],
  },
  {
    id: 'drive',
    rows: [
      { keys: [], action: 'handbrake', bind: 'handbrake' },
      { keys: [], action: 'horn', bind: 'horn' },
      { keys: [], action: 'camera', bind: 'camera' },
      { keys: [], action: 'resetCar', bind: 'resetCar' },
      { keys: [], action: 'getOut', bind: 'interact' },
    ],
  },
  {
    id: 'general',
    rows: [
      { keys: ['M'], action: 'map' },
      { keys: ['Esc'], action: 'pause' },
      { keys: ['G'], action: 'fly' },
      { keys: ['T'], action: 'phone' },
      { keys: ['P'], action: 'photo' },
    ],
  },
];

export const TOUCH_ACTIONS = ['touchMove', 'touchLook', 'touchButtons', 'touchWheel', 'touchInteract'] as const;

/**
 * Index of the tab to focus after an arrow/Home/End key, or null for other keys.
 * In RTL the tab row is mirrored, so ArrowRight moves to the previous tab.
 */
export function nextTabIndex(current: number, count: number, key: string, rtl: boolean): number | null {
  if (count <= 0) return null;
  const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
  const back = rtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === forward) return (current + 1) % count;
  if (key === back) return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

let lastTab: PauseTab = 'game';

/** The tab last shown this session (module-level on purpose; not persisted). */
export function getLastTab(): PauseTab {
  return lastTab;
}

export function setLastTab(tab: PauseTab): void {
  lastTab = tab;
}
