import type { Game } from '../game/Game';

/** Exposed for Playwright probes (`?probe`) and the dev console. */
declare global {
  interface Window {
    __shar?: { game: Game };
  }
}
