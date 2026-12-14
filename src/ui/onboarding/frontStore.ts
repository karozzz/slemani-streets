import { createStore } from 'zustand/vanilla';

/**
 * Which front-door page is open over the title (ADR-032). Interface navigation only — no game state lives here.
 * Pages stack, so Back (Esc, the gamepad's B) returns to where the player came from.
 */
export type FrontPage = 'menu' | 'settings' | 'credits' | 'account' | 'signin' | 'privacy' | 'terms' | 'confirmNew';

export interface FrontState {
  readonly stack: readonly FrontPage[];
}

export const frontStore = createStore<FrontState>(() => ({ stack: ['menu'] }));

export function currentPage(s: FrontState = frontStore.getState()): FrontPage {
  return s.stack[s.stack.length - 1] ?? 'menu';
}

export function openPage(page: FrontPage): void {
  const { stack } = frontStore.getState();
  if (stack[stack.length - 1] === page) return;
  frontStore.setState({ stack: [...stack, page] });
}

/** Back one page; true when there was one to leave. */
export function closePage(): boolean {
  const { stack } = frontStore.getState();
  if (stack.length <= 1) return false;
  frontStore.setState({ stack: stack.slice(0, -1) });
  return true;
}

export function resetPages(): void {
  frontStore.setState({ stack: ['menu'] });
}
