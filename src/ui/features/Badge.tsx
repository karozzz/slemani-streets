import type { Badge as BadgeId } from '../../content/features';

/** Original line-art badge glyphs (24 × 24, currentColor). */
const PATHS: Readonly<Record<BadgeId, string>> = {
  tea: 'M7 6h10l-1.6 11.2A2 2 0 0 1 13.4 19h-2.8a2 2 0 0 1-2-1.8L7 6Zm1.2 4h7.6M9 3c0 1 1 1 1 2M13 3c0 1 1 1 1 2',
  road: 'M9 3 5 21M15 3l4 18M12 5v2M12 10v3M12 16v3',
  boot: 'M8 3v9l-3 3v3h14v-2.5c0-1.5-1-2.5-2.5-2.8L12 12V3H8Zm-3 15h14',
  star: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.8 2.8M15.2 15.2 18 18M18 6l-2.8 2.8M8.8 15.2 6 18M12 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z',
  page: 'M6 3h9l3 3v15H6V3Zm9 0v3h3M9 10h6M9 13h6M9 16h4',
  lens: 'M4 7h3l1.5-2h7L17 7h3v12H4V7Zm8 3a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z',
  hand: 'M7 12V6.5a1.5 1.5 0 0 1 3 0V11m0-6a1.5 1.5 0 0 1 3 0v6m0-5a1.5 1.5 0 0 1 3 0v6m0-3a1.5 1.5 0 0 1 3 0v4c0 4-3 7-7 7h-1c-3 0-5-2-6.5-4.5L4 13a1.5 1.5 0 0 1 2.6-1.5L7 12',
  taxi: 'M4 16v-4l2-5h12l2 5v4H4Zm0 0v2h3v-2m10 0v2h3v-2M4 12h16M10 4h4v3h-4zM7.5 14h.01M16.5 14h.01',
  flag: 'M6 21V3m0 1h12l-2.5 4L18 12H6',
  sun: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm0-5v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8',
};

export function Badge({ id, size = 24 }: { id: BadgeId; size?: number }) {
  return (
    <svg
      className="feat-badge-glyph"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[id]} />
    </svg>
  );
}
