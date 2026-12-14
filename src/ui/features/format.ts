import type { StatFormat } from '../../content/features';
import { formatNumber } from '../i18n';

/** Value text for a stat: metres as km with one decimal, others whole. `t` resolves `features:unit.*`. */
export function formatStat(
  value: number,
  format: StatFormat,
  lang: string,
  t: (key: string, opts: { v: string }) => string,
): string {
  switch (format) {
    case 'km':
      return t('unit.km', { v: formatNumber(Math.floor(value / 100) / 10, lang, 1) });
    case 'kmh':
      return t('unit.kmh', { v: formatNumber(Math.round(value), lang) });
    case 'cash':
      return t('unit.cash', { v: formatNumber(Math.round(value), lang) });
    case 'level':
      return t('unit.level', { v: formatNumber(Math.round(value), lang) });
    case 'count':
      return formatNumber(Math.round(value), lang);
  }
}
