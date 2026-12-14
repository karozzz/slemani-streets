import { setKeyBindings } from '../../engine/input/bindings';
import { haptics } from '../../engine/input/haptics';
import { lookPrefs } from '../../engine/input/FreeFlyInput';
import { applyPalette, fxPrefs } from '../../game/a11y';
import type { Settings } from '../../game/state/Settings';

/**
 * Applies the comfort settings (G19) that live outside the game object: the `<html>` hooks the CSS reads (left-handed
 * touch layout, text size, contrast, captions, flashing), the gameplay palette, the look / sprint preferences of the input reader and the haptics switch. Called at
 * boot and on every settings change.
 */
export function applyComfort(s: Settings): void {
  const root = document.documentElement;
  root.dataset.hand = s.leftHanded ? 'left' : 'right';
  root.dataset.text = s.largeText ? 'large' : 'normal';
  root.style.setProperty('--ui-scale', String(s.uiScale));
  root.dataset.contrast = s.highContrast ? 'high' : 'normal';
  root.dataset.subs = s.subtitles ? 'on' : 'off';
  root.dataset.subSize = s.subtitleSize;
  root.dataset.flash = s.reduceFlashing ? 'reduce' : 'normal';
  fxPrefs.reduceFlashing = s.reduceFlashing;
  applyPalette(s.colourBlind);
  lookPrefs.invert = s.invertLook;
  lookPrefs.leftHanded = s.leftHanded;
  lookPrefs.sprint = s.sprintMode;
  haptics.enabled = s.haptics;
  setKeyBindings(s.keys);
}
