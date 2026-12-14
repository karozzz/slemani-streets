import { createStore } from 'zustand/vanilla';

/**
 * Phone screen helpers (G07): the rotate rule, fullscreen with a landscape lock, the install offer and the screen wake
 * lock. Every browser call here can be refused (iPhone Safari has no element fullscreen and no orientation lock,
 * desktop browsers refuse the lock, wake locks fail on battery saver): each refusal is caught and the game simply
 * carries on as before; nothing is shown to the player except a button that is not there when it can't work.
 */

/** Below this short side (CSS px) an upright touch screen is a phone; tablets play upright as they are. */
export const PHONE_SHORT_SIDE = 600;

/** An upright phone: the HUD and two-thumb controls need the long side across, so play asks to turn it. */
export function needsRotate(width: number, height: number, coarse: boolean): boolean {
  return coarse && height > width && width < PHONE_SHORT_SIDE;
}

interface FullscreenDoc {
  readonly webkitFullscreenEnabled?: boolean;
  readonly webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}
interface FullscreenEl {
  webkitRequestFullscreen?: () => Promise<void> | void;
}
/** `screen.orientation.lock` is missing from TypeScript's DOM types (it is in the spec and in Chromium). */
interface LockableOrientation {
  lock?: (o: 'landscape') => Promise<void>;
}

function fsDoc(): Document & FullscreenDoc {
  return document as Document & FullscreenDoc;
}

/** The browser lets a page go fullscreen (false on iPhone Safari, inside some in-app browsers and when installed). */
export function canFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  if (matchMedia('(display-mode: fullscreen)').matches && !isFullscreen()) return false;
  const d = fsDoc();
  return d.fullscreenEnabled === true || d.webkitFullscreenEnabled === true;
}

export function isFullscreen(): boolean {
  const d = fsDoc();
  return (d.fullscreenElement ?? d.webkitFullscreenElement ?? null) !== null;
}

/**
 * Enters fullscreen (and then asks for a landscape lock, which phones grant only in fullscreen) or leaves it.
 * Resolves false when the browser refused; the caller keeps the button as it was.
 */
export async function toggleFullscreen(): Promise<boolean> {
  const d = fsDoc();
  try {
    if (isFullscreen()) {
      if (d.exitFullscreen) await d.exitFullscreen();
      else await d.webkitExitFullscreen?.();
      return true;
    }
    const el = document.documentElement as HTMLElement & FullscreenEl;
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
    else return false;
  } catch (err) {
    console.warn('fullscreen refused', err);
    return false;
  }
  await lockLandscape();
  return true;
}

/** Asks for landscape; refused on desktops, on iPhones and outside fullscreen. The rotate card covers the rest. */
async function lockLandscape(): Promise<void> {
  const orientation = (typeof screen !== 'undefined' ? screen.orientation : undefined) as
    (ScreenOrientation & LockableOrientation) | undefined;
  if (!orientation?.lock) return;
  try {
    await orientation.lock('landscape');
  } catch {
    // NotSupportedError / SecurityError: the browser keeps rotating with the phone, which is fine.
  }
}

/** Chromium's install offer (not in TypeScript's DOM types). */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isInstallPrompt(e: Event): e is InstallPromptEvent {
  return 'prompt' in e && typeof (e as { prompt?: unknown }).prompt === 'function';
}

export interface InstallState {
  /** 'prompt': the browser offers install (Chromium); 'ios': only Share → Add to Home Screen; 'none': nothing to do. */
  readonly offer: 'prompt' | 'ios' | 'none';
}

/** iPhone / iPad Safari outside the installed app (iPadOS reports a Mac with touch). */
export function isIosBrowser(ua: string, maxTouchPoints: number, standalone: boolean): boolean {
  if (standalone) return false;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

export const installStore = createStore<InstallState>(() => ({ offer: 'none' }));
let deferred: InstallPromptEvent | null = null;

/** Called once at boot, before the browser's early `beforeinstallprompt` can be missed. */
export function listenForInstall(): void {
  if (typeof window === 'undefined') return;
  const standalone =
    matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (isIosBrowser(navigator.userAgent, navigator.maxTouchPoints, standalone)) installStore.setState({ offer: 'ios' });
  window.addEventListener('beforeinstallprompt', (e) => {
    if (!isInstallPrompt(e)) return;
    // Keep the browser's own mini bar away; the pause menu offers it when the player wants it.
    e.preventDefault();
    deferred = e;
    installStore.setState({ offer: 'prompt' });
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installStore.setState({ offer: 'none' });
  });
}

/** Shows the browser's install dialog; the offer goes once it was used (a browser gives one prompt per event). */
export async function promptInstall(): Promise<void> {
  const e = deferred;
  if (!e) return;
  deferred = null;
  installStore.setState({ offer: 'none' });
  try {
    await e.prompt();
    await e.userChoice;
  } catch (err) {
    console.warn('install prompt failed', err);
  }
}

/**
 * Keeps the screen on while `active` (play): re-requested when the page comes back, since the browser drops the lock
 * whenever the tab is hidden. Returns the cleanup. Refusals (no API, battery saver, not visible) are ignored: the
 * phone then dims on its own timer as it would for any page.
 */
export function holdScreenAwake(): () => void {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return () => undefined;
  let lock: WakeLockSentinel | null = null;
  let stopped = false;
  const request = (): void => {
    if (stopped || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    navigator.wakeLock.request('screen').then(
      (l) => {
        if (stopped) void l.release().catch(() => undefined);
        else lock = l;
      },
      () => undefined,
    );
  };
  document.addEventListener('visibilitychange', request);
  request();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', request);
    if (lock) void lock.release().catch(() => undefined);
    lock = null;
  };
}
