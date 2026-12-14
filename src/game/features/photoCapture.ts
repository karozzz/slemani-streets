import { PHOTO_MODE } from '../../content/photoMode';
import { photoFileName } from './photoCamera';

export interface PhotoCaptureOptions {
  /** Corner mark text (the translated game name), or null for none. The look is already in the rendered frame. */
  readonly watermark: string | null;
  /** Right-to-left watermark placement. */
  readonly rtl: boolean;
}

/**
 * Copies the (just drawn) game canvas into a 2D canvas with the look, a soft vignette and the title watermark.
 * Must run in the same task as the render: a WebGL back buffer is cleared once the task ends.
 */
export function composePhoto(source: HTMLCanvasElement, opts: PhotoCaptureOptions): HTMLCanvasElement | null {
  const w = source.width;
  const h = source.height;
  if (w < 2 || h < 2) return null;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, w, h);

  const v = PHOTO_MODE.vignette;
  const r = Math.hypot(w, h) / 2;
  const g = ctx.createRadialGradient(w / 2, h / 2, r * 0.45, w / 2, h / 2, r);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${v})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  if (opts.watermark === null) return out;
  const size = Math.max(12, Math.round(h * PHOTO_MODE.watermarkScale));
  const pad = Math.round(size * 0.9);
  ctx.font = `600 ${size}px 'Noto Sans Arabic', system-ui, sans-serif`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = opts.rtl ? 'left' : 'right';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = size * 0.3;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillText(opts.watermark, opts.rtl ? pad : w - pad, h - pad);
  return out;
}

/** Saves a canvas as a PNG through a temporary `<a download>`; resolves false when the browser cannot encode it. */
export function downloadCanvas(canvas: HTMLCanvasElement, now: Date = new Date()): Promise<boolean> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(false);
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = photoFileName(now);
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      resolve(true);
    }, 'image/png');
  });
}
