import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { OSM_ATTRIBUTION } from '../../content/credits';
import { FACT_KEYS } from '../../content/frontDoor';
import { useGameStore } from '../hooks/useGameStore';
import { formatNumber } from '../i18n';
import { Logo } from './primitives';

/** Seconds a fact stays on screen, and the length of the crossfade between two facts (ms). */
export const FACT_SECONDS = 6;
const FADE_MS = 360;

/** Layered Goyzha-like ridges under a sunrise glow, drawn inline so the splash needs no request. */
export function SplashBackdrop() {
  return (
    <>
      <div className="fd-splash-glow" aria-hidden="true" />
      <svg className="fd-splash-ridges" viewBox="0 0 1600 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <path
          className="fd-ridge fd-ridge-far"
          d="M0 250 L120 214 L210 236 L330 170 L420 204 L560 120 L650 168 L760 132 L860 190 L980 146 L1090 196 L1210 112 L1320 176 L1440 138 L1600 206 L1600 420 L0 420 Z"
        />
        <path
          className="fd-ridge fd-ridge-mid"
          d="M0 306 L90 270 L200 292 L340 226 L440 262 L560 214 L690 276 L820 238 L930 286 L1060 232 L1180 268 L1300 214 L1440 272 L1600 244 L1600 420 L0 420 Z"
        />
        <path
          className="fd-ridge fd-ridge-near"
          d="M0 356 L130 330 L260 350 L400 308 L540 346 L690 318 L840 356 L990 322 L1130 350 L1290 314 L1440 348 L1600 330 L1600 420 L0 420 Z"
        />
      </svg>
    </>
  );
}

function DidYouKnow() {
  const { t } = useTranslation();
  const [index, setIndex] = useState(() => Math.floor(Math.random() * FACT_KEYS.length));
  const [shown, setShown] = useState(true);
  useEffect(() => {
    let swap = 0;
    const timer = window.setInterval(() => {
      setShown(false);
      swap = window.setTimeout(() => {
        setIndex((i) => (i + 1) % FACT_KEYS.length);
        setShown(true);
      }, FADE_MS);
    }, FACT_SECONDS * 1000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(swap);
    };
  }, []);
  return (
    <div className="fd-fact">
      <p className="fd-fact-label">{t('front.didYouKnow')}</p>
      <p className={`fd-fact-text${shown ? ' on' : ''}`}>{t(`front.facts.${FACT_KEYS[index] ?? 'founding'}`)}</p>
    </div>
  );
}

/** Share of the bar for the start blocks; the rest is shader compile and the first frame. */
const CHUNK_SHARE = 0.9;

/** Boot splash with honest progress: the stage, how many city blocks are in, a bar, and a fact about Slemani. */
export function Splash({ leaving = false }: { readonly leaving?: boolean }) {
  const { t, i18n } = useTranslation();
  const phase = useGameStore((s) => s.phase);
  const session = useGameStore((s) => s.session);
  const loaded = useGameStore((s) => s.startLoaded);
  const needed = useGameStore((s) => s.startNeeded);
  const attribution = useGameStore((s) => s.attribution);
  const known = phase === 'loading' && needed > 0;
  const stage =
    phase === 'boot' ? t('loading.boot') : phase === 'loading' ? t('loading.city') : t('front.checkingAccount');
  // Blocks fill 90%: after the last one, shaders compile and the first frame draws before play starts.
  const fraction = known ? CHUNK_SHARE * Math.min(1, Math.max(0, loaded / needed)) : 0;
  const bar = known
    ? { 'aria-valuemin': 0, 'aria-valuemax': needed, 'aria-valuenow': Math.min(loaded, needed) }
    : { 'aria-valuetext': stage };
  return (
    <div
      className={`fd-splash${leaving ? ' is-leaving' : ''}`}
      aria-hidden={leaving ? true : undefined}
      data-testid="loading"
      data-stage={phase === 'ready' ? session : phase}
    >
      <SplashBackdrop />
      <div className="fd-splash-core">
        <Logo />
        <div className="fd-progress">
          <div className="fd-progress-row">
            <span className="fd-progress-stage" role="status">
              {stage}
            </span>
            {known && (
              <span className="fd-progress-count">
                {t('loading.chunks', {
                  loaded: formatNumber(loaded, i18n.language),
                  total: formatNumber(needed, i18n.language),
                })}
              </span>
            )}
          </div>
          <div
            className={`fd-progress-bar${known ? '' : ' is-indeterminate'}`}
            role="progressbar"
            aria-label={stage}
            data-testid="loading-bar"
            {...bar}
          >
            <div
              className="fd-progress-fill"
              style={known ? { transform: `scaleX(${Math.max(0.02, fraction)})` } : undefined}
            />
          </div>
        </div>
        <DidYouKnow />
      </div>
      <p className="fd-splash-credit" dir="ltr">
        {attribution[0] ?? OSM_ATTRIBUTION}
      </p>
    </div>
  );
}
