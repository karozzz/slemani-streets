import { useTranslation } from 'react-i18next';
import type { WeaponId } from '../../content/combat';
import { gameCommands } from '../../game/state/GameStore';
import { formatNumber } from '../i18n';
import { useGameStore, useIsTouch } from '../hooks/useGameStore';

/** Original side-view silhouettes (48 × 24), drawn for this game. */
const ICON_PATHS: Record<WeaponId, string> = {
  fists: 'M15 7h16a4 4 0 0 1 4 4v5a6 6 0 0 1-6 6h-9a6 6 0 0 1-6-6v-6a3 3 0 0 1 1-3z M19 7v6 M24 7v6 M29 7v6',
  pistol: 'M7 6h30v6H23l-1 2h-3l-2 8h-7l2-10H7z',
  smg: 'M3 8h6l2-2h25v2h4v3H32v3h-4v7h-4v-7h-6l-2 3h-4l1-3H3z',
  shotgun: 'M1 9h12l2-2h31v3H32v3H20l-6 2-9 4H1l3-5z M24 13h7v3h-7z',
  rifle: 'M1 8h10l3-2h20v2h13v2H34v3h-6l2 8h-5l-3-8h-8l-6 2-9 4H1l3-6z',
};

function WeaponIcon({ id }: { id: WeaponId }) {
  return (
    <svg viewBox="0 0 48 24" className="wheel-icon" aria-hidden="true">
      <path d={ICON_PATHS[id]} />
    </svg>
  );
}

/**
 * Weapon wheel (GDD §6.4): one segment per weapon, fists at the top, clockwise in slot order. The game drives it
 * (pointer direction, release to take); the segments are also real buttons for clicks and assistive tech.
 */
export function WeaponWheel() {
  const { t, i18n } = useTranslation();
  const wheel = useGameStore((s) => s.weaponWheel);
  const touch = useIsTouch();
  if (!wheel) return null;
  const lng = i18n.language;
  const n = wheel.slots.length;
  const pointed = wheel.slots[wheel.selected];
  const blockedGun = pointed !== undefined && pointed.owned && !pointed.usable;
  return (
    <div className="weapon-wheel" role="dialog" aria-label={t('hud.weaponWheel')} data-testid="weapon-wheel">
      <div className="wheel-dial" dir="ltr">
        {wheel.selected >= 0 && (
          <span className="wheel-needle" style={{ ['--turn' as string]: `${wheel.selected / n}turn` }} />
        )}
        <ul className="wheel-ring">
          {wheel.slots.map((slot, i) => {
            const classes = [
              'wheel-slot',
              i === wheel.selected ? 'selected' : '',
              slot.id === wheel.current ? 'current' : '',
              slot.usable ? '' : 'off',
            ];
            return (
              <li key={slot.id} style={{ ['--turn' as string]: `${i / n}turn` }}>
                <button
                  type="button"
                  className={classes.filter(Boolean).join(' ')}
                  aria-current={slot.id === wheel.current ? 'true' : undefined}
                  aria-disabled={!slot.usable}
                  data-testid={`wheel-${slot.id}`}
                  onClick={() => {
                    if (slot.usable) gameCommands.pickWeapon(slot.id);
                  }}
                >
                  <WeaponIcon id={slot.id} />
                  <span className="wheel-name">{t(`weapon.${slot.id}`)}</span>
                  {slot.id !== 'fists' && slot.owned && (
                    <span className="wheel-ammo">
                      {formatNumber(slot.mag, lng)} / {formatNumber(slot.reserve, lng)}
                    </span>
                  )}
                  {!slot.owned && <span className="visually-hidden">{t('hud.wheelNotCarried')}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="wheel-centre" aria-live="polite">
          <b>{t(`weapon.${pointed?.id ?? wheel.current}`)}</b>
          <span>
            {blockedGun || (wheel.zone && !pointed)
              ? t('hud.noWeapons')
              : pointed
                ? pointed.usable
                  ? t('hud.wheelTake')
                  : t('hud.wheelNotCarried')
                : t('hud.wheelKeep')}
          </span>
        </p>
      </div>
      <p className="wheel-hint">{t(touch ? 'hud.wheelHintTouch' : 'hud.wheelHint')}</p>
    </div>
  );
}
