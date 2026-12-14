import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { featureCommands, featureStore } from '../../../game/features/featureStore';
import { workshopView } from '../../../game/features/modules/workshop';
import { gameStore } from '../../../game/state/GameStore';
import { screenHold } from '../../../game/state/screenHold';
import { useFeatureStore } from '../useFeatureStore';
import { AD_LOCK_SEC, adKind, followAdDue, freePlay, type AdKind } from './schedule';
import avatarUrl from '../../../assets/karoz/avatar.webp';
import promoUrl from '../../../assets/karoz/promo.mp4';
import './followAd.css';
import { useReturnFocus } from '../../hooks/useReturnFocus';

export const HANDLE = 'karoz.dev';
// The https profile link opens the Instagram app on phones that have it (universal / app link), the site otherwise.
export const PROFILE_URL = `https://www.instagram.com/${HANDLE}/`;
const FOLLOWED_KEY = 'shar.igFollowed';

function readFollowed(): boolean {
  try {
    return localStorage.getItem(FOLLOWED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveFollowed(): void {
  try {
    localStorage.setItem(FOLLOWED_KEY, '1');
  } catch {
    // Storage blocked (private mode): the card stays gone for this visit only.
  }
}

/**
 * Counts unpaused play time and asks the player to follow the maker on Instagram (2 min, then every 5 min),
 * alternating the promo video and the follow card.
 */
export function FollowAd() {
  useReturnFocus();
  const open = useFeatureStore((s) => s.followAdOpen);
  const followed = useRef(readFollowed());
  const [kind, setKind] = useState<AdKind>('video');
  useEffect(() => {
    let played = 0;
    let shown = 0;
    let last = Date.now();
    const id = setInterval(() => {
      const now = Date.now();
      // Capped: a throttled background tick must not count the hidden or paused time before it.
      const dt = Math.min((now - last) / 1000, 2);
      last = now;
      if (followed.current) return;
      const hold = workshopView.getState().open || screenHold.getState().rotate;
      if (!freePlay(gameStore.getState(), featureStore.getState(), hold) || document.hidden) return;
      played += dt;
      if (followAdDue(played, shown)) {
        setKind(adKind(shown));
        shown += 1;
        featureCommands.setFollowAdOpen(true);
      }
    }, 1000);
    return () => {
      clearInterval(id);
      featureCommands.setFollowAdOpen(false);
    };
  }, []);
  if (!open) return null;
  const onFollow = () => {
    followed.current = true;
    saveFollowed();
    featureCommands.setFollowAdOpen(false);
  };
  return kind === 'video' ? <VideoAd onFollow={onFollow} /> : <FollowCard onFollow={onFollow} />;
}

function FollowCard({ onFollow }: { onFollow: () => void }) {
  const { t } = useTranslation('features');
  // The "loading" bar runs once; when it is full the card closes by itself.
  useEffect(() => {
    const id = setTimeout(() => featureCommands.setFollowAdOpen(false), AD_LOCK_SEC * 1000);
    return () => clearTimeout(id);
  }, []);
  return (
    <div className="follow-ad" role="dialog" aria-modal="true" aria-labelledby="follow-ad-title">
      <div className="follow-ad-card">
        <span className="follow-ad-tag">{t('followAd.tag')}</span>
        <div className="follow-ad-ring">
          <img src={avatarUrl} alt="" width={96} height={96} />
        </div>
        <h2 id="follow-ad-title">{t('followAd.title')}</h2>
        <p>{t('followAd.body')}</p>
        <a
          className="follow-ad-follow"
          href={PROFILE_URL}
          target="_blank"
          rel="noopener noreferrer"
          autoFocus
          onClick={onFollow}
        >
          {t('followAd.follow')} <bdi dir="ltr">@{HANDLE}</bdi>
        </a>
        <div className="follow-ad-bar" role="progressbar" aria-label={t('followAd.loading')}>
          <span />
        </div>
      </div>
    </div>
  );
}

function FollowButton({ onFollow }: { onFollow: () => void }) {
  const { t } = useTranslation('features');
  return (
    <a className="follow-ad-follow" href={PROFILE_URL} target="_blank" rel="noopener noreferrer" onClick={onFollow}>
      {t('followAd.follow')} <bdi dir="ltr">@{HANDLE}</bdi>
    </a>
  );
}

/** The promo video, played to the end (no skip); closes itself when it ends or cannot play. */
function VideoAd({ onFollow }: { onFollow: () => void }) {
  const { t } = useTranslation('features');
  const video = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const close = () => featureCommands.setFollowAdOpen(false);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    // Browsers may refuse sound without a fresh tap: fall back to muted and offer a sound button.
    v.play().catch(() => {
      v.muted = true;
      setMuted(true);
      v.play().catch((err: unknown) => {
        console.error('promo video failed to play', err);
        close();
      });
    });
  }, []);
  return (
    <div className="follow-ad" role="dialog" aria-modal="true" aria-label={t('followAd.videoLabel')}>
      <div className="follow-ad-card follow-ad-video">
        <span className="follow-ad-tag">{t('followAd.tag')}</span>
        <video
          ref={video}
          src={promoUrl}
          playsInline
          preload="auto"
          onEnded={close}
          onError={() => {
            console.error('promo video failed to load', video.current?.error);
            close();
          }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (v.duration > 0) setProgress(v.currentTime / v.duration);
          }}
        />
        {muted && (
          <button
            type="button"
            className="follow-ad-sound"
            onClick={() => {
              if (video.current) video.current.muted = false;
              setMuted(false);
            }}
          >
            {t('followAd.sound')}
          </button>
        )}
        <FollowButton onFollow={onFollow} />
        <div
          className="follow-ad-bar"
          role="progressbar"
          aria-label={t('followAd.loading')}
          aria-valuenow={Math.round(progress * 100)}
        >
          <span className="follow-ad-bar-live" style={{ transform: `scaleX(${progress})` }} />
        </div>
      </div>
    </div>
  );
}
