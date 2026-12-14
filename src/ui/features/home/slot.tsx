import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { lieLowStore } from '../../../game/features/modules/homes';
import { formatNumber } from '../../i18n';
import './home.css';

const SHOW_MS = 4000;

/** Lying low at your door: a countdown, then whether the heat is gone or the door is watched. */
export default function LieLowChip() {
  const { t, i18n } = useTranslation('features');
  const state = useStore(lieLowStore, (s) => s.state);
  const [hiddenId, setHiddenId] = useState(-1);
  useEffect(() => {
    if (!state || state.kind === 'lying') return;
    const id = setTimeout(() => setHiddenId(state.id), SHOW_MS);
    return () => clearTimeout(id);
  }, [state]);
  if (!state || state.id === hiddenId) return null;
  return (
    <p className={`home-lielow is-${state.kind}`} role="status" data-testid="home-lielow">
      {state.kind === 'lying'
        ? t('home.lying', { n: formatNumber(state.left, i18n.language) })
        : t(`home.lieLow.${state.kind}`)}
    </p>
  );
}
