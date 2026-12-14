import { useEffect, useRef } from 'react';

/**
 * Puts keyboard focus back on whatever opened a dialog once it closes, so Tab carries on from the same place. Only
 * when the opener showed a keyboard focus ring: after a mouse or touch open the HUD button stays unfocused, because a
 * focused button would turn the game's Space (jump) into a click on it.
 */
export function useReturnFocus(): void {
  // Read during the first render, before any effect (the dialog's own focus-in) has moved focus.
  const opener = useRef<Element | null>(typeof document === 'undefined' ? null : document.activeElement);
  useEffect(() => {
    const from = opener.current;
    const byKeyboard = from instanceof HTMLElement && from !== document.body && from.matches(':focus-visible');
    return () => {
      if (byKeyboard && from.isConnected) from.focus();
    };
  }, []);
}
