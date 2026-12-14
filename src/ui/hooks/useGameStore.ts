import { useSyncExternalStore } from 'react';
import { gameStore, type GameSnapshot } from '../../game/state/GameStore';

/** Subscribes a component to one slice of the game snapshot. */
export function useGameStore<T>(selector: (s: GameSnapshot) => T): T {
  return useSyncExternalStore(gameStore.subscribe, () => selector(gameStore.getState()));
}

export function useIsTouch(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = matchMedia('(pointer: coarse)');
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () => matchMedia('(pointer: coarse)').matches,
  );
}
