import { PromptKey } from '../../hud/PromptKey';
import { useTranslation } from 'react-i18next';
import { featureCommands } from '../../../game/features/featureStore';
import { useIsTouch } from '../../hooks/useGameStore';
import { useFeatureStore } from '../useFeatureStore';
import '../dominoes/dominoes.css';

/** The invite's test id: the hub's own places keep their old ids, a module's place is `place-invite-<kind>`. */
function testIdFor(kind: string): string {
  if (kind === 'teahouse') return 'domino-invite';
  if (kind === 'tailor' || kind === 'barber') return `shop-invite-${kind}`;
  return `place-invite-${kind}`;
}

/**
 * Something to do right here (a teahouse table, a shop, a feature module's place): a button on every device; B on a
 * keyboard and D-pad down on a pad reach the same action through the game (`featureAction`).
 */
export function PlaceInvite() {
  const { t } = useTranslation('features');
  const place = useFeatureStore((s) => s.placeNear);
  const touch = useIsTouch();
  if (!place) return null;
  return (
    <button
      type="button"
      className="domino-invite"
      data-testid={testIdFor(place.kind)}
      onClick={() => featureCommands.usePlace()}
    >
      {!touch && <PromptKey action="usePlace" />}
      {t(place.labelKey)}
    </button>
  );
}
