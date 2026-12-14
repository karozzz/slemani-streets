import type { ReactNode } from 'react';

function Icon({ children }: { readonly children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="100%"
      height="100%"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const ICONS: Readonly<Record<string, ReactNode>> = {
  move: (
    <>
      <path d="M12 3v18M3 12h18" />
      <path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />
    </>
  ),
  look: (
    <>
      <path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  sprint: (
    <>
      <circle cx="14.5" cy="5" r="1.8" />
      <path d="m9 21 2.5-5.5L9 13l2-4.5 4 2 2.5 3M12.5 8.5 9 9.5l-2 3" />
    </>
  ),
  map: <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2ZM9 4v14M15 6v14" />,
  talk: (
    <>
      <path d="M4 5h16v11H11l-4.5 4v-4H4Z" />
      <path d="M8 9.5h8M8 12.5h5" />
    </>
  ),
  car: (
    <>
      <path d="M4 16v-4l2-5h12l2 5v4M4 16h16M4 16v2.5M20 16v2.5" />
      <circle cx="8" cy="13.5" r=".6" />
      <circle cx="16" cy="13.5" r=".6" />
    </>
  ),
  drive: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2.2" />
      <path d="M3.5 10.5 9.8 11.4M20.5 10.5l-6.3.9M12 14.2V21" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.2" />
      <path d="M10.5 18.5h3" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
};

/** Tips done in the phone show the phone. */
const ALIASES: Readonly<Record<string, string>> = { jobs: 'phone', race: 'phone' };

export function TipIcon({ name }: { readonly name: string }) {
  return <Icon>{ICONS[ALIASES[name] ?? name] ?? ICONS.move}</Icon>;
}
