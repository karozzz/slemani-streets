import { createStore } from 'zustand/vanilla';

/**
 * The screen asks the game to wait (G07): true while the "turn your phone sideways" card covers play on an upright
 * phone. Written by the UI (`ui/screens/RotateCard.tsx`); the game pauses behind it like behind a menu.
 */
export const screenHold = createStore<{ readonly rotate: boolean }>(() => ({ rotate: false }));
