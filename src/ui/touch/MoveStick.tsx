import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { TOUCH_TUNING } from '../../engine/input/touchMath';
import { moveStick } from '../../engine/input/VirtualControls';

/** How long the "left side: move" hint stays up if the player never touches the screen (ms). */
const HINT_MS = 8000;

/** The hint is shown once per session, even if the controls are re-mounted (getting out of a car, etc.). */
let hintDone = false;

/**
 * Visual for the floating move stick on the left half of the screen: a faded ring in the bottom-left corner while idle
 * (with the controls hint the first few seconds), then a ring centred on the thumb's landing point with the knob
 * following it. Driven by refs from its own animation frame loop, so React never re-renders it. It ignores pointer
 * events and stays on the physical left, like the input it mirrors.
 */
export function MoveStick() {
  const { t } = useTranslation();
  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const base = baseRef.current;
    const knob = knobRef.current;
    if (!base || !knob) return;
    const half = base.offsetWidth / 2;
    const started = performance.now();
    let wasActive = false;
    let raf = 0;
    const hideHint = (): void => {
      hintDone = true;
      if (hintRef.current) hintRef.current.hidden = true;
    };
    const frame = (now: number): void => {
      if (moveStick.active) {
        if (!wasActive) {
          wasActive = true;
          base.classList.add('active');
          hideHint();
        }
        base.style.left = `${moveStick.x0 - half}px`;
        base.style.top = `${moveStick.y0 - half}px`;
        const dx = moveStick.x - moveStick.x0;
        const dy = moveStick.y - moveStick.y0;
        const len = Math.hypot(dx, dy);
        const rim = TOUCH_TUNING.stick.radiusPx;
        const k = len > rim ? rim / len : 1;
        base.classList.toggle('sprint', moveStick.sprint);
        knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
      } else if (wasActive) {
        wasActive = false;
        base.classList.remove('active', 'sprint');
        base.style.left = '';
        base.style.top = '';
        knob.style.transform = '';
      }
      if (!hintDone && now - started > HINT_MS) hideHint();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="move-stick" aria-hidden="true">
      <div ref={baseRef} className="move-stick-base">
        <div ref={knobRef} className="move-stick-knob" />
      </div>
      <p ref={hintRef} className="move-stick-hint" hidden={hintDone}>
        {t('controls.touch')}
      </p>
    </div>
  );
}
