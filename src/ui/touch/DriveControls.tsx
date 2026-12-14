import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { buzz } from '../../engine/input/haptics';
import { padSteer, TOUCH_TUNING } from '../../engine/input/touchMath';
import { virtualControls } from '../../engine/input/VirtualControls';

type HoldKey = 'throttle' | 'brake' | 'handbrake' | 'horn';

function setHold(key: HoldKey, on: boolean): void {
  if (key === 'handbrake' || key === 'horn') virtualControls[key] = on;
  else virtualControls[key] = on ? 1 : 0;
}

/** Touch driving controls. Stick/pedal sides are physical (never mirrored in RTL, handoff §10.5). */
export function DriveControls() {
  const { t } = useTranslation();
  const steerRef = useRef<HTMLDivElement>(null);
  const steerPointer = useRef<number | null>(null);

  // The controls unmount when the mode leaves 'drive' (exit, photo mode, shop) with a finger possibly still down;
  // nothing else would release these, and the next car would drive off by itself.
  useEffect(
    () => () => {
      virtualControls.throttle = 0;
      virtualControls.brake = 0;
      virtualControls.steer = 0;
      virtualControls.handbrake = false;
      virtualControls.horn = false;
    },
    [],
  );

  const updateSteer = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const el = steerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    virtualControls.steer = padSteer((e.clientX - r.left) / r.width, TOUCH_TUNING.steer);
  };

  // Only the finger that steers may let go of the wheel; a second finger lifting elsewhere must not centre it.
  const endSteer = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (steerPointer.current !== e.pointerId) return;
    steerPointer.current = null;
    virtualControls.steer = 0;
  };

  const hold = (key: HoldKey) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      setHold(key, true);
    },
    onPointerUp: () => setHold(key, false),
    onPointerCancel: () => setHold(key, false),
    onLostPointerCapture: () => setHold(key, false),
  });

  return (
    <div className="drive-controls" dir="ltr">
      <div
        ref={steerRef}
        className="steer-pad"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          steerPointer.current = e.pointerId;
          updateSteer(e);
        }}
        onPointerMove={(e) => {
          if (steerPointer.current === e.pointerId) updateSteer(e);
        }}
        onPointerUp={endSteer}
        onPointerCancel={endSteer}
        onLostPointerCapture={endSteer}
      >
        <span aria-hidden="true">◀</span>
        <span aria-hidden="true">▶</span>
      </div>
      <div className="pedals">
        <button
          type="button"
          className="pedal small exit"
          data-testid="touch-exit"
          onPointerDown={() => {
            virtualControls.interact = true;
            buzz('tap');
          }}
        >
          {t('touch.exit')}
        </button>
        <button type="button" className="pedal small horn" {...hold('horn')}>
          {t('touch.horn')}
        </button>
        <button type="button" className="pedal small handbrake" {...hold('handbrake')}>
          {t('touch.handbrake')}
        </button>
        <button type="button" className="pedal brake" {...hold('brake')}>
          {t('touch.brake')}
        </button>
        <button type="button" className="pedal gas" {...hold('throttle')}>
          {t('touch.gas')}
        </button>
      </div>
    </div>
  );
}
