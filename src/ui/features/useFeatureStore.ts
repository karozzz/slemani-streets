import { useStore } from 'zustand';
import { featureStore, type FeatureSnapshot } from '../../game/features/featureStore';

/** Selector hook over the feature layer's UI snapshot (ADR-036). */
export function useFeatureStore<T>(selector: (s: FeatureSnapshot) => T): T {
  return useStore(featureStore, selector);
}
