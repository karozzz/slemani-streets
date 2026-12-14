import { useTranslation } from 'react-i18next';
import { INTERIOR_OPENS_AT, SHOP_OPENS_AT } from '../../content/interiors';
import { useGameStore } from '../hooks/useGameStore';

/** The F prompt's text: a built-in prompt (`prompt.*`) or a feature module's own key (`features` namespace). */
export function usePromptLabel(): string | null {
  const { t } = useTranslation();
  const prompt = useGameStore((s) => s.prompt);
  const key = useGameStore((s) => s.promptKey);
  if (!prompt) return null;
  if (prompt === 'feature') return key ? t(key, { ns: 'features' }) : null;
  if (prompt === 'doorClosed') return t('prompt.doorClosed', { time: INTERIOR_OPENS_AT });
  if (prompt === 'shopClosed') return t('prompt.doorClosed', { time: SHOP_OPENS_AT });
  return t(`prompt.${prompt}`);
}
