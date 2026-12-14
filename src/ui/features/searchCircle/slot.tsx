import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { searchTip } from '../../../game/features/modules/searchCircle';
import './searchCircle.css';

/** The one-time tip the first time the police lose sight of the player. */
export default function SearchTip() {
  const { t } = useTranslation('features');
  const visible = useStore(searchTip, (s) => s.visible);
  if (!visible) return null;
  return (
    <p className="search-tip" role="status" data-testid="search-tip">
      {t('searchCircle.hint')}
    </p>
  );
}
