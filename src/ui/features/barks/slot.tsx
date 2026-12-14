import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { barkLine, liveBubble } from '../../../game/features/modules/barks';
import './barks.css';

/** The speech bubble above a person who talks to the player; follows them on screen without re-rendering React. */
export default function BarkBubble() {
  const { t } = useTranslation('barks');
  const line = useStore(barkLine, (s) => s.line);
  const ref = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!line) return;
    let frame = 0;
    const follow = (): void => {
      const el = ref.current;
      if (el) {
        el.style.left = `${liveBubble.x * 100}%`;
        el.style.top = `${liveBubble.y * 100}%`;
        el.style.opacity = liveBubble.onScreen ? String(liveBubble.alpha) : '0';
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [line]);

  if (!line) return null;
  const text = line.dir ? t(line.key, { dir: t(`barks.dir.${line.dir}`), m: line.m }) : t(line.key);
  return (
    <p
      ref={ref}
      key={line.id}
      className="bark-bubble"
      role="status"
      aria-live="polite"
      dir="auto"
      data-testid="bark-bubble"
    >
      {text}
    </p>
  );
}
