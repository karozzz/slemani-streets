import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { uiSound } from '../primitives';

/** Roving-focus building blocks of the studio: radio groups (cards, swatches) and tabs. Arrow keys follow the reading direction. */

/** +1 / -1 for the arrow keys that move forward / back in a row (mirrored in right-to-left), 0 for other keys. */
export function arrowStep(e: KeyboardEvent<HTMLElement>): number {
  const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
  switch (e.key) {
    case 'ArrowRight':
      return rtl ? -1 : 1;
    case 'ArrowLeft':
      return rtl ? 1 : -1;
    case 'ArrowDown':
      return 1;
    case 'ArrowUp':
      return -1;
    default:
      return 0;
  }
}

function focusTick(e: { currentTarget: HTMLElement }): void {
  if (e.currentTarget.matches(':focus-visible')) uiSound('move');
}

export interface RadioItem<V extends string | number> {
  readonly value: V;
  /** Accessible name. */
  readonly label: string;
  readonly content: ReactNode;
  readonly testId?: string;
  readonly style?: CSSProperties;
}

export interface RadioGroupProps<V extends string | number> {
  readonly label: string;
  readonly items: readonly RadioItem<V>[];
  readonly value: V;
  readonly onChange: (value: V) => void;
  readonly className?: string;
  readonly itemClassName?: string;
  readonly disabled?: boolean;
  readonly testId?: string;
}

/** A radiogroup with roving tabindex; arrow keys select and focus the neighbour (wrapping). */
export function RadioGroup<V extends string | number>({
  label,
  items,
  value,
  onChange,
  className,
  itemClassName,
  disabled = false,
  testId,
}: RadioGroupProps<V>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = items.findIndex((i) => i.value === value);
  const stop = selected < 0 ? 0 : selected;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (disabled || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = arrowStep(e);
    if (step === 0) return;
    e.preventDefault();
    const at = refs.current.findIndex((b) => b === document.activeElement);
    const from = at < 0 ? stop : at;
    const next = (from + step + items.length) % items.length;
    const item = items[next];
    if (!item) return;
    refs.current[next]?.focus();
    onChange(item.value);
  };
  return (
    <div role="radiogroup" aria-label={label} className={className} onKeyDown={onKeyDown} data-testid={testId}>
      {items.map((item, i) => (
        <button
          key={item.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={i === selected}
          aria-label={item.label}
          tabIndex={i === stop ? 0 : -1}
          disabled={disabled}
          className={`${itemClassName ?? ''}${i === selected ? ' on' : ''}`}
          style={item.style}
          data-testid={item.testId}
          onFocus={focusTick}
          onClick={() => {
            if (i !== selected) uiSound('select');
            onChange(item.value);
          }}
        >
          {item.content}
        </button>
      ))}
    </div>
  );
}

export interface TabItem<V extends string> {
  readonly id: V;
  readonly label: string;
  readonly icon: ReactNode;
}

export interface TabsProps<V extends string> {
  readonly label: string;
  readonly tabs: readonly TabItem<V>[];
  readonly active: V;
  readonly onChange: (id: V) => void;
  readonly idPrefix: string;
}

/** Tab list (automatic activation): arrow keys switch tabs, mirrored in right-to-left; Home / End jump. */
export function Tabs<V extends string>({ label, tabs, active, onChange, idPrefix }: TabsProps<V>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const at = tabs.findIndex((t) => t.id === active);
    let next = -1;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else {
      const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
      const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
      if (step !== 0) next = (at + step + tabs.length) % tabs.length;
    }
    const tab = tabs[next];
    if (!tab) return;
    e.preventDefault();
    refs.current[next]?.focus();
    uiSound('select');
    onChange(tab.id);
  };
  return (
    <div role="tablist" aria-label={label} className="stu-tabs" onKeyDown={onKeyDown}>
      {tabs.map((tab, i) => (
        <button
          key={tab.id}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${tab.id}`}
          aria-selected={tab.id === active}
          aria-controls={`${idPrefix}-panel`}
          tabIndex={tab.id === active ? 0 : -1}
          className={`stu-tab${tab.id === active ? ' on' : ''}`}
          data-testid={`creator-tab-${tab.id}`}
          onFocus={focusTick}
          onClick={() => {
            if (tab.id !== active) uiSound('select');
            onChange(tab.id);
          }}
        >
          <span className="stu-tab-icon" aria-hidden="true">
            {tab.icon}
          </span>
          <span className="stu-tab-label">{tab.label}</span>
        </button>
      ))}
    </div>
  );
}
