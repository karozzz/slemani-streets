import type { AccountNotice, GameSnapshot } from '../../../game/state/GameStore';

/** Up to two letters for the avatar disc: first letters of the first two words (name, else the email's local part). */
export function initials(name: string | null, email: string | null): string {
  const source = (name?.trim() || email?.split('@')[0]?.trim() || '').replace(/[._-]+/g, ' ');
  const words = source.split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return '?';
  const letters = words.slice(0, 2).map((w) => Array.from(w)[0] ?? '');
  return letters.join('').toLocaleUpperCase();
}

export const AVATAR_TONES = 5;

/** A stable colour slot (0…4) for a person, so their disc keeps its colour. */
export function avatarTone(seed: string): number {
  let h = 0;
  for (const ch of seed) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return h % AVATAR_TONES;
}

export type NoticeTone = 'success' | 'info' | 'warn';

export interface NoticeView {
  readonly key: string;
  readonly tone: NoticeTone;
}

const NOTICES: Readonly<Record<AccountNotice, NoticeView>> = {
  signedIn: { key: 'acct.notice.signedIn', tone: 'success' },
  signedOut: { key: 'acct.notice.signedOut', tone: 'info' },
  cancelled: { key: 'acct.notice.cancelled', tone: 'info' },
  failed: { key: 'acct.notice.failed', tone: 'warn' },
  unavailable: { key: 'acct.notice.unavailable', tone: 'warn' },
  offline: { key: 'acct.notice.offline', tone: 'info' },
  cloudDown: { key: 'acct.notice.cloudDown', tone: 'warn' },
  deleted: { key: 'acct.notice.deleted', tone: 'success' },
  erased: { key: 'acct.notice.erased', tone: 'success' },
  imported: { key: 'acct.notice.imported', tone: 'success' },
  restored: { key: 'acct.notice.restored', tone: 'warn' },
  newerLocal: { key: 'acct.notice.newerLocal', tone: 'info' },
  storageFull: { key: 'acct.notice.storageFull', tone: 'warn' },
};

export function noticeView(notice: AccountNotice): NoticeView {
  return NOTICES[notice];
}

export const NOTICE_MS = 6000;

export type SyncView = 'idle' | 'saving' | 'saved' | 'error';

/** What the sync dot and the cloud-save card say: `local` (nothing saved yet this session) reads as idle. */
export function syncView(sync: GameSnapshot['sync']): SyncView {
  if (sync.state === 'saving') return 'saving';
  if (sync.state === 'error') return 'error';
  if (sync.state === 'saved' && sync.at !== null) return 'saved';
  return 'idle';
}

/** Whether the sign-in button can work right now. */
export function canSignIn(accounts: GameSnapshot['accounts']): boolean {
  return accounts === 'ready';
}
