import { useEffect } from 'react';
import { featureStore } from '../../game/features/featureStore';
import { gameCommands, gameStore } from '../../game/state/GameStore';

/** M toggles the full map; Escape closes the map or settings, or opens settings (pause menu). */
export function useMapKeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const { mapOpen: open, settingsOpen, phase, session } = gameStore.getState();
      if (
        phase !== 'ready' ||
        session !== 'playing' ||
        featureStore.getState().photoMode ||
        featureStore.getState().phoneOpen ||
        featureStore.getState().dominoesOpen ||
        featureStore.getState().shopOpen !== null
      )
        return;
      if (e.code === 'KeyM' && !settingsOpen) {
        e.preventDefault();
        gameCommands.setMapOpen(!open);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        if (open) gameCommands.setMapOpen(false);
        else gameCommands.setSettingsOpen(!settingsOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
