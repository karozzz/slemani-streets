import { keyBindings } from '../../engine/input/bindings';
import type { FeatureAction } from './module';

/** The (rebindable) key of each feature action; the pad's D-pad sends the same keys (`GamepadInput`). */
export function actionKey(action: FeatureAction): string {
  return keyBindings[action][0] ?? '';
}

/** The feature action a key press asks for, or null (typing in a field, modifiers, key repeat). */
export function actionForKey(e: {
  readonly code: string;
  readonly repeat: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly target: EventTarget | null;
}): FeatureAction | null {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (typeof HTMLElement !== 'undefined' && e.target instanceof HTMLElement) {
    const t = e.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable) return null;
  }
  const actions: readonly FeatureAction[] = ['usePlace', 'list'];
  return actions.find((a) => keyBindings[a].includes(e.code)) ?? null;
}
