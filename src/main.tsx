import '@fontsource/noto-sans-arabic/400.css';
import '@fontsource/noto-sans-arabic/600.css';
import '@fontsource/noto-sans-arabic/700.css';
import '@fontsource/noto-sans-arabic/800.css';
import './ui/styles/tokens.css';
import './ui/styles/global.css';
import './ui/styles/onboarding.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Analytics } from '@vercel/analytics/react';
import { DEFAULT_CHARACTER } from './content/character';
import { TIME_OF_DAY } from './content/timeOfDay';
import { parseHour } from './game/world/TimeOfDay';
import { LocalBackend, resolveSession, takeAuthNotice } from './game/state/Account';
import { gameStore } from './game/state/GameStore';
import { TIERS, type TierId } from './engine/render/QualityTiers';
import { initI18n } from './ui/i18n';
import { App } from './ui/App';
import { offerRealisticOutfits } from './ui/onboarding/studio/model';
import { listenForInstall } from './ui/screens/screenMode';
import { applyComfort } from './ui/screens/comfort';

/** Shown before i18n exists, so these are the only hard-coded user-facing strings (Sorani, English, Arabic). */
const FATAL_TEXT = [
  { lang: 'ckb', dir: 'rtl', title: 'شەقامەکانی سلێمانی', message: 'کێشەیەک ڕوویدا.', reload: 'دووبارە هەوڵ بدەرەوە' },
  { lang: 'en', dir: 'ltr', title: 'Slemani Streets', message: 'Something went wrong.', reload: 'Try again' },
  { lang: 'ar', dir: 'rtl', title: 'شوارع السليمانية', message: 'حدث خطأ ما.', reload: 'حاول مرة أخرى' },
] as const;

/** Plain-DOM error screen for failures that happen before React and i18n can be used. */
function showFatal(uiRoot: HTMLElement | null): void {
  const root = uiRoot ?? document.body;
  root.replaceChildren();
  const box = document.createElement('div');
  box.className = 'boot-splash boot-fatal';
  box.setAttribute('role', 'alert');
  for (const t of FATAL_TEXT) {
    const section = document.createElement('section');
    section.lang = t.lang;
    section.dir = t.dir;
    const title = document.createElement('h1');
    title.textContent = t.title;
    const message = document.createElement('p');
    message.textContent = t.message;
    section.append(title, message);
    box.append(section);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = FATAL_TEXT.map((t) => t.reload).join(' / ');
  button.addEventListener('click', () => location.reload());
  box.append(button);
  root.append(box);
}

// The browser's install offer comes early in the page's life: listen before anything else is awaited.
listenForInstall();
// iOS Safari ignores `user-scalable=no`: a two-thumb pinch on the pads would zoom the page without this.
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
applyComfort(gameStore.getState().settings);
gameStore.subscribe((s, prev) => {
  if (s.settings !== prev.settings) applyComfort(s.settings);
});

async function boot(): Promise<void> {
  const uiRoot = document.getElementById('ui');
  let reactMounted = false;
  // The engine (three.js, Rapier WASM, the game) downloads and parses while the translated UI comes up.
  const engine = Promise.all([import('./game/Game'), import('./engine/render/Renderer')]);
  // Its failure is reported where it is awaited; don't also log it as unhandled while i18n loads.
  engine.catch(() => undefined);
  let rendererInitError: (new () => Error) | null = null;
  try {
    await initI18n();
    const canvas = document.getElementById('world');
    if (!uiRoot || !(canvas instanceof HTMLCanvasElement)) throw new Error('index.html is missing #ui or #world');
    createRoot(uiRoot).render(
      <StrictMode>
        <App />
        {/* Vercel Web Analytics (cookieless page views, see the privacy policy). Production builds only: the dev
            mode would load its debug script from a CDN. */}
        {import.meta.env.PROD && <Analytics mode="production" />}
      </StrictMode>,
    );
    reactMounted = true;

    const [{ Game }, { hasAnyBackend, RendererInitError }] = await engine;
    rendererInitError = RendererInitError;
    const params = new URLSearchParams(location.search);
    // the realistic cast is the default (ADR-045, owner approved 2026-11-14); `?chars=old` brings back the procedural people
    const realisticCast = params.get('chars') !== 'old';
    offerRealisticOutfits(realisticCast);
    if (!hasAnyBackend(params.get('renderer') === 'webgpu')) {
      gameStore.setState({ phase: 'error', errorKey: 'error.noRenderer' });
      return;
    }
    const tierParam = params.get('tier');
    // Sign-in runs while the city loads. Playwright probes use a throwaway profile (`newPlayer` opens the creator)
    // and skip the title and intro unless `front` is given (ADR-032).
    const probe = params.has('probe');
    const frontDoor = !probe || params.has('front');
    const session = resolveSession({
      local: probe
        ? new LocalBackend(params.has('persist'), params.has('newPlayer') ? null : DEFAULT_CHARACTER)
        : new LocalBackend(true),
      notice: takeAuthNotice(),
      onImportOffer: (importOffer) => gameStore.setState({ importOffer }),
    });
    const game = await Game.create({
      canvas,
      // WebGL2 by default (ADR-024); WebGPU is opt-in until its crowd/vertex-format issues are fixed.
      forceWebGL: params.get('renderer') !== 'webgpu',
      forcedTier: tierParam && tierParam in TIERS ? (tierParam as TierId) : null,
      // Production builds point at the Cloudflare Worker (VITE_CITY_URL, ADR-039); local runs serve public/city.
      cityUrl: import.meta.env.VITE_CITY_URL ?? '/city',
      startMode: params.get('mode') === 'fly' ? 'fly' : params.get('mode') === 'drive' ? 'drive' : 'foot',
      // Probes hold the clock (default: the afternoon look) unless `?time=` names an hour.
      fixedHour: parseHour(params.get('time')) ?? (probe ? TIME_OF_DAY.probeHour : null),
      // Probes keep a clear sky unless asked (`?weather=rain`) so screenshots and tests stay comparable.
      weather: params.get('weather') === 'rain' ? 'rain' : params.get('weather') === 'clear' || probe ? 'clear' : null,
      realisticHumans: realisticCast,
    });
    if (import.meta.env.DEV || probe) window.__shar = { game };
    game.start();
    const start = await session;
    gameStore.setState({ accounts: start.accounts, notice: start.notice, importOffer: null });
    await game.attachAccount(start.backend, { frontDoor });
  } catch (err) {
    console.error(err);
    if (!reactMounted) {
      showFatal(uiRoot);
      return;
    }
    gameStore.setState({
      phase: 'error',
      errorKey: rendererInitError && err instanceof rendererInitError ? 'error.noRenderer' : 'error.loadFailed',
    });
  }
}

void boot();
