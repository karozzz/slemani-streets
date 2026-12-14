import type { ReactNode } from 'react';

/** Small inline line icons (24 px grid, 1.8 stroke) for the account screens. Decorative: always aria-hidden. */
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

export const PersonIcon = () => (
  <Icon>
    <circle cx="12" cy="8" r="3.6" />
    <path d="M4.5 20c.6-3.8 3.6-6 7.5-6s6.9 2.2 7.5 6" />
  </Icon>
);

export const CloudIcon = () => (
  <Icon>
    <path d="M7 18.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.5 9.6 4.4 4.4 0 0 0 7 18.5Z" />
    <path d="m9.5 13.5 2 2 3.5-3.8" />
  </Icon>
);

export const ShieldIcon = () => (
  <Icon>
    <path d="M12 3.2 5 6v5.6c0 4.2 2.8 7.5 7 9.2 4.2-1.7 7-5 7-9.2V6l-7-2.8Z" />
    <path d="m9 12 2.3 2.3L15.2 10" />
  </Icon>
);

export const GiftIcon = () => (
  <Icon>
    <rect x="3.5" y="9" width="17" height="11" rx="1.6" />
    <path d="M3.5 13h17M12 9v11" />
    <path d="M12 9c-1.2-3.6-5.4-3.6-5.4-1.2 0 1.4 2 1.2 5.4 1.2Zm0 0c1.2-3.6 5.4-3.6 5.4-1.2 0 1.4-2 1.2-5.4 1.2Z" />
  </Icon>
);

export const CheckIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12.3 2.8 2.8L16.2 9.4" />
  </Icon>
);

export const InfoIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5.2" />
    <circle cx="12" cy="7.8" r="0.6" fill="currentColor" />
  </Icon>
);

export const WarnIcon = () => (
  <Icon>
    <path d="M12 4 2.8 19.5h18.4L12 4Z" />
    <path d="M12 10v4.4" />
    <circle cx="12" cy="17" r="0.6" fill="currentColor" />
  </Icon>
);

export const CloseIcon = () => (
  <Icon>
    <path d="m6.5 6.5 11 11m0-11-11 11" />
  </Icon>
);

export const TrashIcon = () => (
  <Icon>
    <path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7M10 11v5m4-5v5" />
  </Icon>
);

export const SignOutIcon = () => (
  <Icon>
    <path d="M10 4.5H6.2a1.7 1.7 0 0 0-1.7 1.7v11.6a1.7 1.7 0 0 0 1.7 1.7H10" />
    <path d="M15 8l4 4-4 4M19 12H9.5" />
  </Icon>
);
