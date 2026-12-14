import { keyBindings, keyLabel, PAD_GLYPHS, type KeyAction } from '../../engine/input/bindings';
import { useInputDevice } from '../onboarding/useInputDevice';

/** The cap's text: the controller button on a pad, else the player's bound key. */
export function promptKeyText(action: KeyAction, pad: boolean): string {
  return pad ? PAD_GLYPHS[action] : keyLabel(keyBindings[action][0] ?? '');
}

/** Key cap for an action prompt: the player's bound key, or the controller button when a pad was used last. */
export function PromptKey({ action, className }: { action: KeyAction; className?: string }) {
  const device = useInputDevice();
  const pad = device === 'gamepad';
  return (
    <kbd className={pad ? `${className ?? ''} pad-glyph`.trim() : className} dir="ltr" lang="en">
      {promptKeyText(action, pad)}
    </kbd>
  );
}
