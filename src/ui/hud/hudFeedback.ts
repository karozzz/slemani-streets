import { formatNumber } from '../i18n';

export const HEAT_SEGMENTS = 5;

/** Fill (0 or 1) of each gauge segment for a heat level; the level is clamped to the gauge. */
export function heatSegmentFills(level: number, segments = HEAT_SEGMENTS): number[] {
  const lit = Math.max(0, Math.min(segments, Math.floor(level)));
  return Array.from({ length: segments }, (_, i) => (i < lit ? 1 : 0));
}

/** Cash change to announce, or null. The first real value (initial load) is only a baseline. */
export function cashChange(previous: number | null, next: number | null): number | null {
  if (previous === null || next === null) return null;
  const delta = next - previous;
  return delta === 0 ? null : delta;
}

/** "+1,000 IQD" / "−200 IQD" with a real minus sign, localized digits. */
export function formatCashDelta(delta: number, lang: string, currency: string): string {
  const sign = delta < 0 ? '−' : '+';
  return `${sign}${formatNumber(Math.abs(delta), lang)} ${currency}`;
}

/** Eased count-up value at progress 0..1 (rounded to whole currency units). */
export function countUpValue(from: number, to: number, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  const eased = 1 - (1 - p) * (1 - p) * (1 - p);
  return Math.round(from + (to - from) * eased);
}

/** 0 = fine, 1 = low (<=30%), 2 = critical (<=15%); never while knocked out. */
export function lowHealthLevel(health: number, max: number, knockedOut: boolean): 0 | 1 | 2 {
  if (knockedOut || max <= 0) return 0;
  const f = health / max;
  if (f <= 0.15) return 2;
  if (f <= 0.3) return 1;
  return 0;
}
