import { useTranslation } from 'react-i18next';
import { formatNumber } from '../i18n';
import { useGameStore, useIsTouch } from '../hooks/useGameStore';
import { DriveControls } from '../touch/DriveControls';
import { FootControls } from '../touch/FootControls';
import {
  ActionPrompt,
  Crosshair,
  DamageFlash,
  HealthBars,
  HeatMeter,
  KnockedOut,
  LowHealthVignette,
  WeaponPanel,
} from './CombatHud';
import { Minimap } from './Minimap';
import { TopBar } from './TopBar';
import {
  Blink,
  ChapterCard,
  DialogueBox,
  DialogueSkip,
  ObjectiveBanner,
  RetryBanner,
  StatusChip,
  Toasts,
} from './MissionHud';
import { Speedometer } from './Speedometer';
import { WeaponWheel } from './WeaponWheel';
import { FeatureSlots } from '../features/FeatureUi';

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

/** Debug stats panel; isolated so its 10 Hz updates don't re-render the rest of the HUD. */
function HudStats() {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const fps = useGameStore((s) => s.fps);
  const backend = useGameStore((s) => s.backend);
  const tier = useGameStore((s) => s.tier);
  const renderScale = useGameStore((s) => s.renderScale);
  const loaded = useGameStore((s) => s.chunksLoaded);
  const total = useGameStore((s) => s.chunksTotal);
  const drawCalls = useGameStore((s) => s.drawCalls);
  const lat = useGameStore((s) => s.lat);
  const lon = useGameStore((s) => s.lon);
  const altitude = useGameStore((s) => s.altitude);
  return (
    <aside className="hud-stats" aria-live="off">
      <Stat label={t('hud.fps')} value={formatNumber(fps, lng)} testId="fps" />
      <Stat
        label={t('hud.frameTime')}
        value={t('hud.ms', { value: formatNumber(fps > 0 ? 1000 / fps : 0, lng, 1) })}
        testId="frame-time"
      />
      <Stat
        label={t('hud.renderScale')}
        value={t('settings.resolution_pct', { value: formatNumber(Math.round(renderScale * 100), lng) })}
        testId="render-scale"
      />
      <Stat label={t('hud.backend')} value={backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'} testId="backend" />
      <Stat label={t('hud.tier')} value={t(`tier.${tier}`)} testId="tier" />
      <Stat
        label={t('hud.chunks')}
        value={`${formatNumber(loaded, lng)} / ${formatNumber(total, lng)}`}
        testId="chunks"
      />
      <Stat label={t('hud.drawCalls')} value={formatNumber(drawCalls, lng)} testId="draw-calls" />
      <Stat
        label={t('hud.position')}
        value={`${formatNumber(lat, lng, 4)}, ${formatNumber(lon, lng, 4)} · ${t('hud.altitude', { value: formatNumber(altitude, lng) })}`}
        testId="position"
      />
    </aside>
  );
}

export function Hud() {
  const { t } = useTranslation();
  const attribution = useGameStore((s) => s.attribution);
  const touch = useIsTouch();
  const mode = useGameStore((s) => s.mode);
  const showStats = useGameStore((s) => s.settings.debug && s.settings.showStats);

  return (
    <div className="hud" data-testid="hud" data-mode={mode}>
      <h1 className="visually-hidden">{t('title')}</h1>
      <StatusChip />
      <TopBar />
      {showStats && <HudStats />}
      <LowHealthVignette />
      <DamageFlash />
      <div className="radar">
        <HealthBars />
        <Minimap />
      </div>
      <div className="top-center">
        <HeatMeter />
        <ObjectiveBanner />
        <DialogueSkip />
        <RetryBanner />
        <Toasts />
        <FeatureSlots />
      </div>
      <ChapterCard />
      {mode === 'foot' && <Crosshair />}
      <ActionPrompt />
      {mode === 'foot' && <WeaponPanel />}
      {mode === 'drive' && <Speedometer />}
      {mode === 'drive' && touch && <DriveControls />}
      {mode === 'foot' && touch && <FootControls />}
      {mode === 'foot' && <WeaponWheel />}
      <DialogueBox />
      <KnockedOut />
      <Blink />
      <footer className="hud-bottom">
        <p className="attribution" dir="ltr">
          <span>{t('credits.data')}: </span>
          {attribution.slice(0, 2).join(' · ')}
        </p>
      </footer>
    </div>
  );
}
