import { useEffect } from 'react';
import { featureCommands, featureStore } from '../../../game/features/featureStore';
import { gameStore } from '../../../game/state/GameStore';

/** T opens the phone while playing (the open phone handles T / Esc itself). */
export function usePhoneKeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'KeyT' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const g = gameStore.getState();
      const f = featureStore.getState();
      if (g.phase !== 'ready' || g.session !== 'playing' || g.mapOpen || g.settingsOpen) return;
      if (f.photoMode || f.phoneOpen || f.dominoesOpen || f.shopOpen) return;
      e.preventDefault();
      featureCommands.setPhoneOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
