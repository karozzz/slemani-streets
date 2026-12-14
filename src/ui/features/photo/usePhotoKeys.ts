import { useEffect } from 'react';
import { featureCommands, featureStore } from '../../../game/features/featureStore';
import { gameStore } from '../../../game/state/GameStore';

/** P while playing opens photo mode; the game refuses when something is in the way (dialogue, travel, knocked out). */
export function usePhotoKeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'KeyP' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const { phase, session, settingsOpen, mapOpen } = gameStore.getState();
      if (phase !== 'ready' || session !== 'playing' || settingsOpen || mapOpen) return;
      if (featureStore.getState().photoMode) return;
      e.preventDefault();
      featureCommands.enterPhoto();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
