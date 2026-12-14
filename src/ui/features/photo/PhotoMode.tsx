import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { PHOTO_LOOK_IDS, PHOTO_MODE, type PhotoLookId } from '../../../content/photoMode';
import { PAD, stick } from '../../../engine/input/GamepadInput';
import { featureCommands } from '../../../game/features/featureStore';
import { gameCommands } from '../../../game/state/GameStore';
import { useIsTouch } from '../../hooks/useGameStore';
import { useInputDevice } from '../../onboarding/useInputDevice';
import { formatNumber } from '../../i18n';
import '../features.css';
import './photo.css';

const TAP_SLOP_PX = 8;

/** Keys that move the view while held (relative to the view yaw) and roll it. */
const PAN_KEYS: Readonly<Record<string, readonly [number, number]>> = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

function isField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLSelectElement;
}

/**
 * Photo mode overlay: a drag surface over the frozen game, a bottom bar with FOV, roll, look, take photo / hide /
 * close, and the shutter flash. The game keeps drawing; looks are a CSS filter on the canvas.
 */
export function PhotoMode() {
  const { t, i18n } = useTranslation('features');
  const touch = useIsTouch();
  const pad = useInputDevice() === 'gamepad';
  const [start] = useState(() => featureCommands.photoState());
  const [fov, setFov] = useState(Math.round(start.fovDeg));
  const [roll, setRoll] = useState(Math.round(start.rollDeg));
  const [look, setLook] = useState<PhotoLookId>('none');
  const [hour, setHour] = useState(start.hour);
  const [grid, setGrid] = useState(false);
  const [mark, setMark] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(0);
  const [failed, setFailed] = useState(0);
  const surface = useRef<HTMLDivElement>(null);
  const markRef = useRef(mark);
  const busyRef = useRef(false);
  const rollRef = useRef(start.rollDeg);
  const rtl = i18n.dir() === 'rtl';

  useEffect(() => featureCommands.photoSetLook(look), [look]);
  useEffect(() => {
    markRef.current = mark;
  }, [mark]);

  const take = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    gameCommands.uiSound('confirm');
    const ok = await featureCommands.capturePhoto({
      watermark: markRef.current ? t('photo.watermark') : null,
      rtl,
    });
    busyRef.current = false;
    setBusy(false);
    if (ok) setFlash((n) => n + 1);
    else {
      gameCommands.uiSound('error');
      setFailed((n) => n + 1);
    }
  }, [t, rtl]);

  useEffect(() => {
    if (failed === 0) return;
    const id = window.setTimeout(() => setFailed(0), PHOTO_MODE.errorMs);
    return () => window.clearTimeout(id);
  }, [failed]);

  useEffect(() => {
    if (flash === 0) return;
    const id = window.setTimeout(() => setFlash(0), PHOTO_MODE.flashMs);
    return () => window.clearTimeout(id);
  }, [flash]);

  // Keyboard and gamepad: exit, hide, shoot, and held keys / sticks for panning, turning, zooming and rolling.
  useEffect(() => {
    const held = new Set<string>();
    let raf = 0;
    let last = performance.now();
    let padPrev: readonly boolean[] = [];
    const roll = (spin: number, dt: number): void => {
      const next = Math.max(
        PHOTO_MODE.rollDeg.min,
        Math.min(PHOTO_MODE.rollDeg.max, rollRef.current + spin * PHOTO_MODE.rollSpeedDeg * dt),
      );
      rollRef.current = next;
      featureCommands.photoSetRoll(next);
      setRoll(Math.round(next));
    };
    const pollPad = (dt: number): void => {
      const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
      const pad = pads.find((p) => p?.connected && p.mapping === 'standard');
      if (!pad) return;
      const down = pad.buttons.map((b) => b.pressed);
      const tapped = (i: number): boolean => down[i] === true && padPrev[i] !== true;
      padPrev = down;
      const l = stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
      if (l.x !== 0 || l.y !== 0) featureCommands.photoPan(l.x, -l.y, dt);
      const r = stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
      if (r.x !== 0 || r.y !== 0) {
        featureCommands.photoRotate(-r.x * PHOTO_MODE.padTurnRad * dt, r.y * PHOTO_MODE.padTurnRad * dt);
      }
      const zoom = (pad.buttons[PAD.lt]?.value ?? 0) - (pad.buttons[PAD.rt]?.value ?? 0);
      if (Math.abs(zoom) > 0.05) featureCommands.photoZoom(PHOTO_MODE.padZoomRate ** (zoom * dt));
      const spin = (down[PAD.rb] ? 1 : 0) - (down[PAD.lb] ? 1 : 0);
      if (spin !== 0) roll(spin, dt);
      if (tapped(PAD.a)) void take();
      if (tapped(PAD.b)) featureCommands.exitPhoto();
      if (tapped(PAD.y)) setHidden((h) => !h);
      if (tapped(PAD.x)) setGrid((g) => !g);
    };
    const loop = (now: number): void => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      pollPad(dt);
      let r = 0;
      let f = 0;
      for (const code of held) {
        const v = PAN_KEYS[code];
        if (v) {
          r += v[0];
          f += v[1];
        }
      }
      if (r !== 0 || f !== 0) featureCommands.photoPan(Math.sign(r), Math.sign(f), dt);
      const spin = (held.has('KeyE') ? 1 : 0) - (held.has('KeyQ') ? 1 : 0);
      if (spin !== 0) roll(spin, dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const onDown = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        if (!e.repeat) featureCommands.exitPhoto();
      } else if (e.code === 'KeyH') {
        e.preventDefault();
        if (!e.repeat) setHidden((h) => !h);
      } else if (e.code === 'KeyG' && !isField(e.target)) {
        e.preventDefault();
        if (!e.repeat) setGrid((g) => !g);
      } else if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (!e.repeat) void take();
      } else if ((e.code in PAN_KEYS || e.code === 'KeyQ' || e.code === 'KeyE') && !isField(e.target)) {
        e.preventDefault();
        held.add(e.code);
      }
    };
    const onUp = (e: KeyboardEvent): void => {
      held.delete(e.code);
    };
    const onBlur = (): void => held.clear();
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [take]);

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      featureCommands.photoZoom(e.deltaY > 0 ? PHOTO_MODE.wheelFactor : 1 / PHOTO_MODE.wheelFactor);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Pointer gestures: one pointer rotates, two pinch-zoom and pan with their midpoint; a tap on empty space shows the panel again.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  const pinch = useRef(0);
  const mid = useRef<{ x: number; y: number } | null>(null);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) moved.current = 0;
    else moved.current = TAP_SLOP_PX + 1;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
      mid.current = a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const p = pointers.current.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    moved.current += Math.abs(dx) + Math.abs(dy);
    if (pointers.current.size === 1) {
      featureCommands.photoRotate(-dx * PHOTO_MODE.dragRadPerPx, dy * PHOTO_MODE.dragRadPerPx);
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current > 0 && d > 0) featureCommands.photoZoom(pinch.current / d);
      pinch.current = d;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      // pan(right, forward, dt) moves panSpeed·dt metres: dt is chosen so the view moves touchPanMPerPx per pixel
      if (mid.current)
        featureCommands.photoPan(
          mid.current.x - mx,
          my - mid.current.y,
          PHOTO_MODE.touchPanMPerPx / PHOTO_MODE.panSpeed,
        );
      mid.current = { x: mx, y: my };
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const wasTap = pointers.current.size === 1 && moved.current <= TAP_SLOP_PX;
    pointers.current.delete(e.pointerId);
    pinch.current = 0;
    mid.current = null;
    if (wasTap && hidden) setHidden(false);
  };

  const looks: ReadonlyArray<{ value: PhotoLookId; label: string }> = PHOTO_LOOK_IDS.map((id) => ({
    value: id,
    label: t(`photo.look.${id}`),
  }));

  return (
    <div className="photo" data-testid="photo-mode">
      <div
        ref={surface}
        className="photo-surface"
        data-testid="photo-surface"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      {grid && <div className="photo-grid" aria-hidden="true" data-testid="photo-grid" />}
      {flash > 0 && (
        <div
          className="photo-flash"
          data-testid="photo-flash"
          style={{ animationDuration: `${PHOTO_MODE.flashMs}ms` }}
        />
      )}
      {!hidden && (
        <>
          <p className="photo-hint">{t(pad ? 'photo.hintPad' : touch ? 'photo.hintTouch' : 'photo.hint')}</p>
          {failed > 0 && (
            <p className="photo-error" role="alert" data-testid="photo-error">
              {t('photo.error')}
            </p>
          )}
          <section className="photo-bar" data-testid="photo-panel" aria-label={t('photo.title')}>
            <label className="photo-slider">
              <span>
                {t('photo.fov')} <b dir="ltr">{formatNumber(fov, i18n.language)}°</b>
              </span>
              <input
                type="range"
                min={PHOTO_MODE.fovDeg.min}
                max={PHOTO_MODE.fovDeg.max}
                step={1}
                value={fov}
                data-testid="photo-fov"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setFov(v);
                  featureCommands.photoSetFov(v);
                }}
              />
            </label>
            <label className="photo-slider">
              <span>
                {t('photo.roll')} <b dir="ltr">{formatNumber(roll, i18n.language)}°</b>
              </span>
              <input
                type="range"
                min={PHOTO_MODE.rollDeg.min}
                max={PHOTO_MODE.rollDeg.max}
                step={1}
                value={roll}
                data-testid="photo-roll"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  rollRef.current = v;
                  setRoll(v);
                  featureCommands.photoSetRoll(v);
                }}
              />
            </label>
            <label className="photo-slider">
              <span>
                {t('photo.time')}{' '}
                <b dir="ltr">
                  {formatNumber(Math.floor(hour), i18n.language)}:
                  {formatNumber(Math.floor((hour % 1) * 60), i18n.language).padStart(2, formatNumber(0, i18n.language))}
                </b>
              </span>
              <input
                type="range"
                min={0}
                max={23.75}
                step={0.25}
                value={hour}
                data-testid="photo-time"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setHour(v);
                  featureCommands.photoSetHour(v);
                }}
              />
            </label>
            <div className="photo-look">
              <span>{t('photo.looks')}</span>
              <div className="segmented" role="radiogroup" aria-label={t('photo.looks')} data-testid="photo-look">
                {looks.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={o.value === look}
                    data-value={o.value}
                    className={o.value === look ? 'on' : ''}
                    onClick={() => setLook(o.value)}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="photo-toggles">
              <label>
                <input
                  type="checkbox"
                  checked={grid}
                  data-testid="photo-grid-toggle"
                  onChange={(e) => setGrid(e.target.checked)}
                />
                {t('photo.grid')}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={mark}
                  data-testid="photo-mark-toggle"
                  onChange={(e) => setMark(e.target.checked)}
                />
                {t('photo.mark')}
              </label>
            </div>
            <div className="photo-actions">
              <button
                type="button"
                className="photo-take"
                data-testid="photo-take"
                disabled={busy}
                onClick={() => void take()}
              >
                {t('photo.take')}
              </button>
              <button
                type="button"
                className="photo-secondary"
                data-testid="photo-hide"
                onClick={() => setHidden(true)}
              >
                {t('photo.hide')}
              </button>
              <button
                type="button"
                className="photo-secondary"
                data-testid="photo-close"
                onClick={() => featureCommands.exitPhoto()}
              >
                {t('photo.close')}
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
