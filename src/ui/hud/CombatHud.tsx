import { PromptKey } from './PromptKey';
import { usePromptLabel } from './promptLabel';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PLAYER_BALANCE } from '../../content/combat';
import { formatNumber } from '../i18n';
import { useGameStore, useIsTouch } from '../hooks/useGameStore';
import { heatSegmentFills, lowHealthLevel } from './hudFeedback';

/** Health and armor bars (always shown in play). */
export function HealthBars() {
  const { t } = useTranslation();
  const health = useGameStore((s) => Math.round(s.combat?.health ?? PLAYER_BALANCE.maxHealth));
  const armor = useGameStore((s) => Math.round(s.combat?.armor ?? 0));
  return (
    <div className="health-bars" data-testid="health">
      <div className="bar health" role="meter" aria-label={t('hud.health')} aria-valuenow={health}>
        <div className="trail" style={{ transform: `scaleX(${health / PLAYER_BALANCE.maxHealth})` }} />
        <div className="fill" style={{ transform: `scaleX(${health / PLAYER_BALANCE.maxHealth})` }} />
      </div>
      {armor > 0 && (
        <div className="bar armor" role="meter" aria-label={t('hud.armor')} aria-valuenow={armor}>
          <div style={{ transform: `scaleX(${armor / PLAYER_BALANCE.maxArmor})` }} />
        </div>
      )}
    </div>
  );
}

/** Original beacon icon: a siren dome on a base with two rays. */
function Beacon() {
  return (
    <svg viewBox="0 0 24 24" className="heat-icon" aria-hidden="true">
      <path d="M6 17 A6 6 0 0 1 18 17 Z" />
      <rect x="4" y="18.5" width="16" height="2.5" rx="1" />
      <path d="M12 3 V5.5 M3.5 7 L5.5 8.8 M20.5 7 L18.5 8.8" className="rays" />
    </svg>
  );
}

const HEAT_LOST_MS = 2500;

/** Heat gauge: beacon, five-segment bar (amber to pomegranate), level; pops on a rise, calm chip when lost. */
export function HeatMeter() {
  const { t, i18n } = useTranslation();
  const heat = useGameStore((s) => s.combat?.heat ?? 0);
  const searching = useGameStore((s) => s.combat?.searching ?? false);
  const escape = useGameStore((s) => s.combat?.escape ?? 0);
  const settled = useGameStore((s) => s.combat?.settled ?? false);
  const [pop, setPop] = useState(0);
  const [lost, setLost] = useState(false);
  const prev = useRef(heat);
  useEffect(() => {
    const before = prev.current;
    prev.current = heat;
    if (heat === before) return;
    // A fine, a respray or lying low settles the heat: that is not losing the police.
    const lostNow = heat === 0 && before > 0 && !settled;
    const apply = setTimeout(() => {
      if (heat > before) setPop((k) => k + 1);
      setLost(lostNow);
    }, 0);
    const hide = lostNow ? setTimeout(() => setLost(false), HEAT_LOST_MS) : undefined;
    return () => {
      clearTimeout(apply);
      if (hide !== undefined) clearTimeout(hide);
    };
  }, [heat, settled]);
  if (heat === 0) {
    return lost ? (
      <div className="heat-lost" role="status" data-testid="heat-lost">
        {t('hud.heatLost')}
      </div>
    ) : null;
  }
  const lng = i18n.language;
  return (
    <div
      key={pop}
      className={`heat-meter${searching ? ' searching' : ''}${pop > 0 ? ' pop' : ''}`}
      data-testid="heat"
      role="status"
      aria-label={t('hud.heat', { level: formatNumber(heat, lng) })}
    >
      <Beacon />
      <span className="heat-body">
        <span className="heat-label">{searching ? t('hud.searching') : t('hud.heatShort')}</span>
        <span className="heat-bar" aria-hidden="true">
          {heatSegmentFills(heat).map((fill, i) => (
            <i key={i} className={fill > 0 ? 'on' : undefined} />
          ))}
        </span>
      </span>
      <b className="heat-level">{formatNumber(heat, lng)}</b>
      {searching && (
        <span className="heat-escape" aria-hidden="true" data-testid="heat-escape" data-progress={escape}>
          <i style={{ inlineSize: `${Math.round((1 - escape) * 100)}%` }} />
        </span>
      )}
    </div>
  );
}

/** Red edge vignette that pulses when health is low (CSS only); the knocked-out screen takes over at zero. */
export function LowHealthVignette() {
  const level = useGameStore((s) =>
    lowHealthLevel(
      s.combat?.health ?? PLAYER_BALANCE.maxHealth,
      PLAYER_BALANCE.maxHealth,
      s.combat?.knockedOut ?? false,
    ),
  );
  if (level === 0) return null;
  return <div className={`low-health l${level}`} data-testid="low-health" aria-hidden="true" />;
}

/** Current weapon, ammo (magazine / spare) and reload progress. */
export function WeaponPanel() {
  const { t, i18n } = useTranslation();
  const weapon = useGameStore((s) => s.combat?.weapon ?? 'pistol');
  const mag = useGameStore((s) => s.combat?.mag ?? 0);
  const reserve = useGameStore((s) => s.combat?.reserve ?? 0);
  const reloading = useGameStore((s) => s.combat?.reloading ?? -1);
  const touch = useIsTouch();
  const lng = i18n.language;
  return (
    <div className="weapon-panel" data-testid="weapon">
      <span className="weapon-name">{t(`weapon.${weapon}`)}</span>
      {weapon === 'fists' && (
        <span className="weapon-keys" data-testid="weapon-keys">
          {t(touch ? 'aim.weaponKeysTouch' : 'aim.weaponKeys', { ns: 'features' })}
        </span>
      )}
      {weapon !== 'fists' && (
        <span className="ammo" data-testid="ammo">
          <b>{formatNumber(mag, lng)}</b> / {formatNumber(reserve, lng)}
        </span>
      )}
      {reloading >= 0 && (
        <span className="reload-bar" aria-label={t('hud.reloading')}>
          <span style={{ transform: `scaleX(${reloading})` }} />
        </span>
      )}
    </div>
  );
}

/** Crosshair while aiming (gap follows the weapon spread) and a hit marker when a shot lands. */
export function Crosshair() {
  // Full crosshair while aiming a gun; a lighter hip reticle whenever a gun is in hand (shots go to the screen
  // centre, so the player always sees where); a centre dot while aiming fists. Nothing in a no-weapon zone.
  const kind = useGameStore((s): 'full' | 'hip' | 'dot' | null => {
    const c = s.combat;
    if (s.mode !== 'foot' || !c || c.knockedOut || c.noWeaponZone) return null;
    if (c.weapon === 'fists') return s.aiming ? 'dot' : null;
    return s.aiming ? 'full' : 'hip';
  });
  const spread = useGameStore((s) => s.combat?.spread ?? 1);
  const hits = useGameStore((s) => s.hitsDealt);
  const [marker, setMarker] = useState(false);
  const last = useRef(hits);
  useEffect(() => {
    if (hits === last.current) return;
    last.current = hits;
    const on = setTimeout(() => setMarker(true), 0);
    const off = setTimeout(() => setMarker(false), 160);
    return () => {
      clearTimeout(on);
      clearTimeout(off);
    };
  }, [hits]);
  const gap = 4 + spread * 7;
  return (
    <div className="crosshair-wrap" aria-hidden="true">
      {(kind === 'full' || kind === 'hip') && (
        <div
          className={`crosshair${kind === 'hip' ? ' hip' : ''}`}
          data-testid={kind === 'full' ? 'crosshair' : 'crosshair-hip'}
          style={{ ['--gap' as string]: `${gap}px` }}
        >
          <i className="t" />
          <i className="b" />
          <i className="l" />
          <i className="r" />
        </div>
      )}
      {kind === 'dot' && <div className="crosshair dot" data-testid="crosshair-dot" />}
      {marker && <div className="hit-marker" />}
    </div>
  );
}

/** Red edge flash on taking damage, strongest on the side it came from. */
export function DamageFlash() {
  const taken = useGameStore((s) => s.hitsTaken);
  const bearing = useGameStore((s) => s.damageBearing);
  const [flash, setFlash] = useState(0);
  const last = useRef(taken);
  useEffect(() => {
    if (taken === last.current) return;
    last.current = taken;
    const on = setTimeout(() => setFlash((f) => f + 1), 0);
    return () => clearTimeout(on);
  }, [taken]);
  if (flash === 0) return null;
  const deg = (-bearing * 180) / Math.PI;
  return (
    <div key={flash} className="damage-flash" style={{ ['--bearing' as string]: `${deg}deg` }} aria-hidden="true" />
  );
}

/** Context prompt (F to get in / take a car) and the no-weapon zone notice. */
export function ActionPrompt() {
  const { t } = useTranslation();
  const touch = useIsTouch();
  // Touch players get a button for this instead (FootControls).
  const label = usePromptLabel();
  const stopping = useGameStore((s) => s.prompt === 'stopping');
  // Braking to get out has no button to press: shown on touch too, without a key.
  const prompt = touch && !stopping ? null : label;
  const zone = useGameStore((s) => s.mode === 'foot' && (s.combat?.noWeaponZone ?? false));
  if (!prompt && !zone) return null;
  return (
    <div className="action-prompt" role="status" data-testid="prompt">
      {prompt && (
        <span>
          {!stopping && <PromptKey action="interact" />} {prompt}
        </span>
      )}
      {zone && <span className="zone">{t('hud.noWeapons')}</span>}
    </div>
  );
}

/** Knocked out (original wording, never GTA's): shown until the respawn fade takes over. */
export function KnockedOut() {
  const { t } = useTranslation();
  const out = useGameStore((s) => s.combat?.knockedOut ?? false);
  if (!out) return null;
  return (
    <div className="knocked-out" role="alert" data-testid="knocked-out">
      <p className="ko-title">{t('hud.knockedOut')}</p>
      <p className="ko-sub">{t('hud.knockedOutSub')}</p>
    </div>
  );
}
