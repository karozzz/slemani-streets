import { useTranslation } from 'react-i18next';
import avatarUrl from '../../../assets/karoz/avatar.webp';
import { HANDLE, PROFILE_URL } from './FollowAd';

/**
 * Instagram follow button. It sits inside a screen's own layout so it never covers that screen's buttons: the title
 * and loading screens' top-end row (photo and handle), and the play HUD's top bar (`compact`: the photo alone).
 */
export function FollowChip({ compact = false }: { readonly compact?: boolean }) {
  const { t } = useTranslation('features');
  const label = `${t('followAd.chipLabel')} @${HANDLE}`;
  return (
    <a
      className={compact ? 'follow-chip follow-chip-compact' : 'follow-chip'}
      href={PROFILE_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      title={compact ? label : undefined}
    >
      <span className="follow-ad-ring">
        <img src={avatarUrl} alt="" width={40} height={40} />
      </span>
      {!compact && (
        <span className="follow-chip-text">
          <span>{t('followAd.chip')}</span>
          <bdi dir="ltr">@{HANDLE}</bdi>
        </span>
      )}
    </a>
  );
}
