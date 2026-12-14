import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { gameCommands, type UiSound } from '../../game/state/GameStore';
import { focusables, handleArrowKey } from './nav';

/**
 * Front-door building blocks (ADR-032): buttons with interface sounds, full-screen pages, modal dialogs and the
 * game's mark. Styles live in `styles/onboarding.css` (`fd-` prefix) on the tokens in `styles/tokens.css`.
 */
export function uiSound(kind: UiSound): void {
  gameCommands.uiSound(kind);
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'menu';

export interface FdButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: Variant;
  /** Sound on press (null: silent). */
  readonly sound?: UiSound | null;
  readonly icon?: ReactNode;
}

/** A button of the design system; keyboard / gamepad focus ticks softly, a press plays `sound`. */
export function FdButton({
  variant = 'secondary',
  sound = 'select',
  icon,
  className,
  children,
  ...rest
}: FdButtonProps) {
  const { onClick, onFocus, type, ...other } = rest;
  return (
    <button
      type={type ?? 'button'}
      className={`fd-btn fd-btn-${variant}${className ? ` ${className}` : ''}`}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) uiSound('move');
        onFocus?.(e);
      }}
      onClick={(e) => {
        if (sound) uiSound(sound);
        onClick?.(e);
      }}
      {...other}
    >
      {icon && (
        <span className="fd-btn-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="fd-btn-label">{children}</span>
    </button>
  );
}

/** Arrow keys (and the gamepad) move focus inside the element the returned handler is attached to. */
export function useArrowNav(): {
  ref: React.RefObject<HTMLDivElement | null>;
  onKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
} {
  const ref = useRef<HTMLDivElement | null>(null);
  return {
    ref,
    onKeyDown: (e) => {
      if (ref.current) handleArrowKey(ref.current, e.nativeEvent);
    },
  };
}

/** Focuses the first control (or `[data-autofocus]`) when mounted, and gives focus back when unmounted. */
function useInitialFocus(ref: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = ref.current;
    if (root) {
      const preferred = root.querySelector<HTMLElement>('[data-autofocus]');
      (preferred ?? focusables(root)[0] ?? root).focus({ preventScroll: true });
    }
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [ref]);
}

/** Tab stays inside the element (modal pages and dialogs). */
function trapTab(root: HTMLElement, e: ReactKeyboardEvent): void {
  if (e.key !== 'Tab') return;
  const list = focusables(root);
  const first = list[0];
  const last = list[list.length - 1];
  if (!first || !last) return;
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * The Back chevron, drawn (not a text glyph: `‹` is mirrored by the bidi algorithm, so a CSS flip would turn it back)
 * and flipped once by CSS in right-to-left languages so it always points towards the reading start.
 */
export function BackArrow() {
  return (
    <svg
      className="fd-back-arrow"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m15 5-7 7 7 7" />
    </svg>
  );
}

export interface PageProps {
  readonly title: string;
  readonly onBack: () => void;
  readonly children: ReactNode;
  readonly testId?: string;
  /** Extra controls in the header's end side. */
  readonly actions?: ReactNode;
  readonly width?: 'narrow' | 'wide';
}

/** A full-screen page over the title (settings, credits, account, legal): header with Back, scrolling body. */
export function Page({ title, onBack, children, testId, actions, width = 'narrow' }: PageProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const headingId = useId();
  useInitialFocus(ref);
  return (
    <div
      ref={ref}
      className="fd-page"
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      data-testid={testId}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          uiSound('back');
          onBack();
          return;
        }
        if (ref.current) {
          trapTab(ref.current, e);
          handleArrowKey(ref.current, e.nativeEvent);
        }
      }}
    >
      <div className={`fd-page-sheet fd-page-${width}`}>
        <header className="fd-page-head">
          <FdButton
            variant="ghost"
            sound="back"
            className="fd-back"
            icon={<BackArrow />}
            onClick={onBack}
            data-testid="page-back"
          >
            {t('front.back')}
          </FdButton>
          <h2 id={headingId}>{title}</h2>
          <div className="fd-page-actions">{actions}</div>
        </header>
        <div className="fd-page-body">{children}</div>
      </div>
    </div>
  );
}

export interface DialogProps {
  readonly title: string;
  readonly children: ReactNode;
  /** Esc / B / clicking outside. */
  readonly onCancel: () => void;
  readonly actions: ReactNode;
  readonly testId?: string;
  readonly tone?: 'default' | 'danger';
}

/** Modal confirmation dialog (alertdialog): focus is trapped inside and returns where it was afterwards. */
export function Dialog({ title, children, onCancel, actions, testId, tone = 'default' }: DialogProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const headingId = useId();
  const bodyId = useId();
  useInitialFocus(ref);
  return (
    <div
      className="fd-dialog-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={ref}
        className={`fd-dialog fd-dialog-${tone}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={bodyId}
        data-testid={testId}
        tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            uiSound('back');
            onCancel();
            return;
          }
          if (ref.current) {
            trapTab(ref.current, e);
            handleArrowKey(ref.current, e.nativeEvent);
          }
        }}
      >
        <h2 id={headingId}>{title}</h2>
        <div id={bodyId} className="fd-dialog-body">
          {children}
        </div>
        <div className="fd-dialog-actions">{actions}</div>
      </div>
    </div>
  );
}

/**
 * The game's mark: Goyzha's ridge line under a rising sun (eight short rays — deliberately not the flag's 21),
 * above the wordmark. Purely decorative; the name is real text so it is translated and read out.
 */
export function Logo({ size = 'hero' }: { readonly size?: 'hero' | 'small' }) {
  const { t } = useTranslation();
  return (
    <div className={`fd-logo fd-logo-${size}`}>
      <svg className="fd-logo-mark" viewBox="0 0 120 64" aria-hidden="true">
        <g className="fd-logo-sun">
          <circle cx="60" cy="40" r="13" />
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
            const a = Math.PI + (i + 0.5) * (Math.PI / 8);
            return (
              <line
                key={i}
                x1={60 + Math.cos(a) * 18}
                y1={40 + Math.sin(a) * 18}
                x2={60 + Math.cos(a) * 25}
                y2={40 + Math.sin(a) * 25}
              />
            );
          })}
        </g>
        <path
          className="fd-logo-ridge-back"
          d="M0 54 L18 40 L30 46 L46 30 L58 38 L72 24 L88 36 L100 30 L120 44 L120 64 L0 64 Z"
        />
        <path className="fd-logo-ridge" d="M0 60 L22 48 L36 52 L52 42 L66 50 L82 40 L98 48 L120 50 L120 64 L0 64 Z" />
      </svg>
      <h1 className="fd-logo-word">{t('title')}</h1>
      <p className="fd-logo-tag">{t('front.tagline')}</p>
    </div>
  );
}
