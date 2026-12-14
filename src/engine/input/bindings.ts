/**
 * Rebindable keyboard actions. Each action has a primary key (the one the player can change in the controls tab)
 * followed by fixed extra keys (arrows, the right-hand Shift…). The readers (foot, drive, move) look codes up in
 * `keyBindings`, which `applyComfort` rebuilds from the saved overrides.
 */
export type BindContext = 'foot' | 'drive' | 'both';

interface KeyActionDef {
  readonly ctx: BindContext;
  /** Default codes (`KeyboardEvent.code`), primary first. */
  readonly keys: readonly string[];
}

export const KEY_ACTIONS = {
  forward: { ctx: 'both', keys: ['KeyW', 'ArrowUp'] },
  back: { ctx: 'both', keys: ['KeyS', 'ArrowDown'] },
  left: { ctx: 'both', keys: ['KeyA', 'ArrowLeft'] },
  right: { ctx: 'both', keys: ['KeyD', 'ArrowRight'] },
  interact: { ctx: 'both', keys: ['KeyF', 'KeyE'] },
  usePlace: { ctx: 'both', keys: ['KeyB'] },
  list: { ctx: 'both', keys: ['KeyJ'] },
  sprint: { ctx: 'foot', keys: ['ShiftLeft', 'ShiftRight'] },
  walk: { ctx: 'foot', keys: ['AltLeft', 'AltRight'] },
  jump: { ctx: 'foot', keys: ['Space'] },
  reload: { ctx: 'foot', keys: ['KeyR'] },
  fists: { ctx: 'foot', keys: ['KeyQ'] },
  crouch: { ctx: 'foot', keys: ['KeyC', 'ControlLeft'] },
  view: { ctx: 'foot', keys: ['KeyV'] },
  handbrake: { ctx: 'drive', keys: ['Space'] },
  horn: { ctx: 'drive', keys: ['KeyH'] },
  camera: { ctx: 'drive', keys: ['KeyC'] },
  resetCar: { ctx: 'drive', keys: ['KeyR'] },
} as const satisfies Record<string, KeyActionDef>;

export type KeyAction = keyof typeof KEY_ACTIONS;
export const KEY_ACTION_IDS = Object.keys(KEY_ACTIONS) as KeyAction[];

/** Keys with a fixed meaning everywhere (menus, map, phone, photo, fly, weapon wheel and slots): never rebindable. */
export const RESERVED_CODES: readonly string[] = [
  'Escape',
  'KeyM',
  'KeyT',
  'KeyP',
  'KeyG',
  'Tab',
  'Digit1',
  'Digit2',
  'Digit3',
  'Digit4',
  'MetaLeft',
  'MetaRight',
];

/** Saved overrides: action → its new primary code. */
export type KeyOverrides = Partial<Record<KeyAction, string>>;
export type KeyBindings = Record<KeyAction, readonly string[]>;

function isKeyAction(id: string): id is KeyAction {
  return Object.hasOwn(KEY_ACTIONS, id);
}

/** Overrides from storage (untrusted): unknown actions and malformed codes are dropped. */
export function sanitizeOverrides(raw: Readonly<Record<string, string>>): KeyOverrides {
  const out: KeyOverrides = {};
  for (const [id, code] of Object.entries(raw)) {
    if (isKeyAction(id) && /^[A-Za-z0-9]{1,24}$/.test(code)) out[id] = code;
  }
  return out;
}

/** Full bindings: each override replaces its action's primary key; a default extra equal to it is not repeated. */
export function bindingsFrom(over: KeyOverrides): KeyBindings {
  const out = {} as KeyBindings;
  for (const id of KEY_ACTION_IDS) {
    const [primary, ...extra] = KEY_ACTIONS[id].keys;
    const p = over[id] ?? primary;
    out[id] = [p, ...extra.filter((c) => c !== p)];
  }
  return out;
}

/** New overrides with `action` on `code`; going back to the default key drops the override. */
export function rebound(keys: KeyOverrides, action: KeyAction, code: string): KeyOverrides {
  const next = { ...keys };
  if (code === KEY_ACTIONS[action].keys[0]) delete next[action];
  else next[action] = code;
  return next;
}

function overlaps(a: BindContext, b: BindContext): boolean {
  return a === b || a === 'both' || b === 'both';
}

/**
 * For each action whose primary key is also used by another action that can be active at the same time (or is a
 * reserved key), the first such clash. Foot and drive actions may share keys (Space jumps or handbrakes).
 */
export function findConflicts(b: KeyBindings): Partial<Record<KeyAction, KeyAction | 'reserved'>> {
  const out: Partial<Record<KeyAction, KeyAction | 'reserved'>> = {};
  for (const id of KEY_ACTION_IDS) {
    const code = b[id][0];
    if (code === undefined) continue;
    if (RESERVED_CODES.includes(code)) {
      out[id] = 'reserved';
      continue;
    }
    const other = KEY_ACTION_IDS.find(
      (o) => o !== id && overlaps(KEY_ACTIONS[id].ctx, KEY_ACTIONS[o].ctx) && b[o].includes(code),
    );
    if (other) out[id] = other;
  }
  return out;
}

/** Live bindings the input readers use (mutable, like `lookPrefs`). */
export const keyBindings: KeyBindings = bindingsFrom({});

export function setKeyBindings(over: KeyOverrides): void {
  Object.assign(keyBindings, bindingsFrom(over));
}

/** Short Latin key-cap label for a code. */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  const arrows: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  if (arrows[code]) return arrows[code];
  return code.replace(/(Left|Right)$/, '').replace('Control', 'Ctrl');
}

/**
 * Controller button shown for each action when a pad was used last (`GamepadInput` mapping). Generic position
 * letters and arrows only: "L"/"R" stick, bumpers ("LB"/"RB"), the face letters, the d-pad as arrows.
 */
export const PAD_GLYPHS: Readonly<Record<KeyAction, string>> = {
  forward: 'L ↑',
  back: 'L ↓',
  left: 'L ←',
  right: 'L →',
  interact: 'Y',
  usePlace: '✚↓',
  list: '✚←',
  sprint: 'LB',
  walk: 'L ½',
  jump: 'A',
  reload: 'X',
  fists: '—',
  crouch: 'B',
  view: 'R3',
  handbrake: 'A',
  horn: 'B',
  camera: '✚→',
  resetCar: '✚↑',
};
