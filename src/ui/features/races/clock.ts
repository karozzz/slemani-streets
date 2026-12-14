import { formatNumber } from '../../i18n';

/** m:ss.t in the reader's digits. */
export function raceClock(tenths: number, lang: string): string {
  const m = Math.floor(tenths / 600);
  const s = Math.floor(tenths / 10) % 60;
  const f = (n: number): string => formatNumber(n, lang);
  return `${f(m)}:${s < 10 ? f(0) : ''}${f(s)}.${f(tenths % 10)}`;
}
