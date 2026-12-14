import { usePromptLabel } from '../hud/promptLabel';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { WEAPON_WHEEL } from '../../content/weaponWheel';
import { buzz } from '../../engine/input/haptics';
import { virtualControls } from '../../engine/input/VirtualControls';
import { useGameStore } from '../hooks/useGameStore';
import { MoveStick } from './MoveStick';

type Edge = 'jump' | 'reload' | 'interact';

/** Weapon button press: where it landed, and the long-press timer that turns it into the weapon wheel. */
interface WeaponPress {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * On-foot touch buttons. Moving (left half) and looking (right half) use the canvas drag areas; these buttons sit
 * on top: fire (hold), aim (toggle), jump, reload, next weapon (tap; a long press opens the weapon wheel, drag to a
 * weapon and lift to take it) and the get-in prompt. While a dialogue is open the
 * buttons and the move stick are gone (the player stands still, the dialogue box takes the space and tapping it
 * advances the talk).
 */
export function FootControls() {
  const { t } = useTranslation();
  const prompt = usePromptLabel();
  const aiming = useGameStore((s) => s.aiming);
  const fists = useGameStore((s) => s.combat?.weapon === 'fists');
  const talking = useGameStore((s) => s.dialogue !== null);
  useEffect(() => {
    if (!talking) return;
    virtualControls.fire = false;
    virtualControls.sprint = false;
  }, [talking]);
  // The controls unmount mid-hold (getting in, the shop, photo mode): nothing else would release these.
  useEffect(
    () => () => {
      virtualControls.fire = false;
      virtualControls.sprint = false;
      virtualControls.lookX = 0;
      virtualControls.lookY = 0;
      virtualControls.wheel = false;
    },
    [],
  );
  const weaponPress = useRef<WeaponPress | null>(null);
  // A long-press timer left running after unmount would hold the wheel "pressed" for good.
  useEffect(
    () => () => {
      const timer = weaponPress.current?.timer;
      if (timer !== undefined && timer !== null) clearTimeout(timer);
    },
    [],
  );
  const endWeapon = (choose: boolean): void => {
    const press = weaponPress.current;
    if (!press) return;
    weaponPress.current = null;
    if (press.timer !== null) {
      // Let go before the long press: the old quick swap to the next weapon.
      clearTimeout(press.timer);
      if (choose) virtualControls.weaponNext = true;
      return;
    }
    if (!choose) virtualControls.wheelCancel = true;
    virtualControls.wheel = false;
    virtualControls.wheelX = 0;
    virtualControls.wheelY = 0;
  };
  const fireAt = useRef<{ x: number; y: number } | null>(null);
  const endFire = (): void => {
    virtualControls.fire = false;
    fireAt.current = null;
  };
  const tap = (key: Edge) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      virtualControls[key] = true;
      if (key !== 'reload') buzz('tap');
    },
  });
  return (
    <div className="foot-controls" dir="ltr">
      {!talking && <MoveStick />}
      {!talking && (
        <div className="foot-buttons">
          {prompt && (
            <button type="button" className="pedal small enter" data-testid="touch-enter" {...tap('interact')}>
              {prompt}
            </button>
          )}
          <button
            type="button"
            className="pedal small weapon"
            onPointerDown={(e) => {
              e.preventDefault();
              if (weaponPress.current) return;
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Capture can be refused (synthetic or already-ended pointers); the drag then ends at the button.
              }
              const press: WeaponPress = { id: e.pointerId, x: e.clientX, y: e.clientY, timer: null };
              press.timer = setTimeout(() => {
                press.timer = null;
                virtualControls.wheel = true;
              }, WEAPON_WHEEL.longPressMs);
              weaponPress.current = press;
            }}
            onPointerMove={(e) => {
              const press = weaponPress.current;
              if (!press || press.id !== e.pointerId || press.timer !== null) return;
              const r = WEAPON_WHEEL.touchRadiusPx;
              virtualControls.wheelX = (e.clientX - press.x) / r;
              virtualControls.wheelY = (e.clientY - press.y) / r;
            }}
            onPointerUp={() => endWeapon(true)}
            onPointerCancel={() => endWeapon(false)}
            onLostPointerCapture={() => endWeapon(true)}
          >
            {t('touch.weapon')}
          </button>
          {!fists && (
            <button type="button" className="pedal small reload" {...tap('reload')}>
              {t('touch.reload')}
            </button>
          )}
          <button type="button" className="pedal small jump" {...tap('jump')}>
            {t('touch.jump')}
          </button>
          <button
            type="button"
            className="pedal small crouch"
            onPointerDown={(e) => {
              e.preventDefault();
              virtualControls.crouch = true;
            }}
          >
            {t('touch.crouch')}
          </button>
          <button
            type="button"
            className="pedal small sprint"
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              virtualControls.sprint = true;
            }}
            onPointerUp={() => (virtualControls.sprint = false)}
            onPointerCancel={() => (virtualControls.sprint = false)}
            onLostPointerCapture={() => (virtualControls.sprint = false)}
          >
            {t('touch.sprint')}
          </button>
          <button
            type="button"
            className={`pedal aim${aiming ? ' on' : ''}`}
            aria-pressed={aiming}
            onPointerDown={(e) => {
              e.preventDefault();
              virtualControls.aim = !virtualControls.aim;
            }}
          >
            {t('touch.aim')}
          </button>
          <button
            type="button"
            className="pedal fire"
            onPointerDown={(e) => {
              e.preventDefault();
              virtualControls.fire = true;
              fireAt.current = { x: e.clientX, y: e.clientY };
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Capture can be refused (synthetic or already-ended pointers); firing still works without it.
              }
            }}
            onPointerMove={(e) => {
              // Dragging the held Fire button looks around, so one thumb can shoot and aim at once.
              const at = fireAt.current;
              if (!at || !virtualControls.fire) return;
              virtualControls.lookX += e.clientX - at.x;
              virtualControls.lookY += e.clientY - at.y;
              at.x = e.clientX;
              at.y = e.clientY;
            }}
            onPointerUp={endFire}
            onPointerCancel={endFire}
            onLostPointerCapture={endFire}
          >
            {fists ? t('touch.punch') : t('touch.fire')}
          </button>
        </div>
      )}
    </div>
  );
}
