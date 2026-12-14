import { useRef, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FRONT_DOOR } from '../../../content/frontDoor';
import { STUDIO_TUNING } from '../../../content/studio';
import { gameCommands, gameStore } from '../../../game/state/GameStore';
import { useGameStore } from '../../hooks/useGameStore';
import { FdButton } from '../primitives';
import { RadioGroup } from './controls';
import { Glyph } from './icons';

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function setZoom(zoom: number): void {
  gameCommands.studioView({ zoom: clamp01(zoom) });
}

/**
 * The transparent layer over the 3D view: drag (mouse or touch) turns the character, wheel or pinch zooms. It only
 * forwards the gestures to the studio camera (a positive turn moves the camera to its right, so the character's front
 * turns towards the left of the screen: dragging right gives a negative turn); nothing is drawn here.
 */
export function StageSurface() {
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const dragging = useRef(false);
  const el = useRef<HTMLDivElement | null>(null);

  const spread = (): number => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch.current = pointers.current.size === 2 ? spread() : null;
    dragging.current = true;
    el.current?.classList.add('is-dragging');
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const last = pointers.current.get(e.pointerId);
    if (!last) return;
    const dx = e.clientX - last.x;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2) {
      const now = spread();
      if (pinch.current !== null)
        setZoom(gameStore.getState().studioZoom + (now - pinch.current) * STUDIO_TUNING.pinchZoom);
      pinch.current = now;
    } else if (dx !== 0) {
      gameCommands.studioView({ turn: -dx * FRONT_DOOR.studio.dragTurn });
    }
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>): void => {
    pointers.current.delete(e.pointerId);
    pinch.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (pointers.current.size === 0) {
      dragging.current = false;
      el.current?.classList.remove('is-dragging');
    }
  };
  const wheel = (e: ReactWheelEvent<HTMLDivElement>): void => {
    setZoom(gameStore.getState().studioZoom - e.deltaY * STUDIO_TUNING.wheelZoom);
  };
  return (
    <div
      ref={el}
      className="stu-stage"
      data-testid="creator-stage"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onWheel={wheel}
    />
  );
}

/** Rotate, Body / Face and Reset view, centred along the bottom of the stage. */
export function StageControls() {
  const { t } = useTranslation();
  const zoom = useGameStore((s) => s.studioZoom);
  const view = zoom >= 0.5 ? 'face' : 'body';
  return (
    <div className="stu-controls" dir="ltr">
      <FdButton
        variant="secondary"
        className="stu-round"
        aria-label={t('studio.stage.rotateLeft')}
        title={t('studio.stage.rotateLeft')}
        data-testid="creator-rotate-left"
        onClick={() => gameCommands.studioView({ turn: STUDIO_TUNING.turnStep })}
        icon={
          <span className="stu-flip">
            <Glyph name="turn" />
          </span>
        }
      />
      <RadioGroup
        label={t('studio.stage.view')}
        className="stu-seg"
        itemClassName="stu-seg-item"
        value={view}
        testId="creator-zoom"
        onChange={(v) => setZoom(v === 'face' ? 1 : 0)}
        items={[
          { value: 'body', label: t('studio.stage.body'), content: t('studio.stage.body') },
          { value: 'face', label: t('studio.stage.face'), content: t('studio.stage.face') },
        ]}
      />
      <FdButton
        variant="secondary"
        className="stu-round"
        aria-label={t('studio.stage.rotateRight')}
        title={t('studio.stage.rotateRight')}
        data-testid="creator-rotate-right"
        onClick={() => gameCommands.studioView({ turn: -STUDIO_TUNING.turnStep })}
        icon={<Glyph name="turn" />}
      />
      <FdButton
        variant="ghost"
        className="stu-reset-view"
        data-testid="creator-reset-view"
        onClick={() => gameCommands.studioView({ reset: true })}
      >
        {t('studio.stage.resetView')}
      </FdButton>
    </div>
  );
}
