import GUI from 'lil-gui';

/** Dev-only debug panel (lil-gui). Enabled in dev builds, `VITE_BUILD_CHANNEL=dev`, or with `?debug`. */
export function debugEnabled(): boolean {
  const channel = import.meta.env['VITE_BUILD_CHANNEL'] as string | undefined;
  return import.meta.env.DEV || channel === 'dev' || new URLSearchParams(location.search).has('debug');
}

export function createDebugPanel(title: string): GUI {
  const gui = new GUI({ title, width: 260 });
  gui.domElement.style.zIndex = '50';
  gui.close();
  return gui;
}
