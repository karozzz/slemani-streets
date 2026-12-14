import i18next, { type TFunction } from 'i18next';
import { CanvasTexture, MeshStandardMaterial, MeshStandardNodeMaterial, SRGBColorSpace } from 'three/webgpu';
import { attribute, float, max, select, step, texture } from 'three/tsl';
import { ADS, TRADES, WORLD_SIGNS, type WorldSignsConfig } from '../../content/worldSigns';
import ar from '../../content/worldSignStrings/ar.json';
import ckb from '../../content/worldSignStrings/ckb.json';
import en from '../../content/worldSignStrings/en.json';
import { NIGHT } from './nightUniforms';
import { SIGN_LAYOUT, adItem, plateItem, plateNumber, tradeItem, type AtlasLayout } from './worldSigns';

type Rgb = readonly [number, number, number];
type Ctx = CanvasRenderingContext2D;

const FONT = '"Noto Sans Arabic", Roboto, system-ui, sans-serif';

// World signs read the same in every UI language (Sorani title, English + Arabic subtitle), so all three bundles load
// eagerly here instead of through the lazy UI loader.
const signI18n = i18next.createInstance();
void signI18n.init({
  resources: { ckb: { features: ckb }, en: { features: en }, ar: { features: ar } },
  ns: ['features'],
  defaultNS: 'features',
  lng: 'ckb',
  initAsync: false,
  interpolation: { escapeValue: false },
});
const tr: Record<'ckb' | 'en' | 'ar', TFunction> = {
  ckb: signI18n.getFixedT('ckb'),
  en: signI18n.getFixedT('en'),
  ar: signI18n.getFixedT('ar'),
};

const css = (c: Rgb): string => `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;

/** Writes `text` at (x, y) in the largest weight-`weight` size up to `px` that fits `maxW`. */
function fitText(ctx: Ctx, text: string, x: number, y: number, px: number, maxW: number, weight: number, rtl: boolean) {
  let size = px;
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.font = `${weight} ${size}px ${FONT}`;
  while (size > 8 && ctx.measureText(text).width > maxW) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${FONT}`;
  }
  ctx.fillText(text, x, y);
}

function drawAtlas(ctx: Ctx, layout: AtlasLayout, cfg: WorldSignsConfig): void {
  const [cw, ch] = cfg.atlas.cellPx;
  const rect = (id: string): [number, number, number, number] => {
    const r = layout.rects.get(id);
    if (!r) throw new Error(`no atlas item "${id}"`);
    return [r.col * cw, r.row * ch, r.cols * cw, r.rows * ch];
  };
  ctx.textBaseline = 'middle';
  for (const trade of TRADES) {
    const key = `worldSigns.trade.${trade}`;
    cfg.palettes.forEach((pal, p) => {
      const [x, y, w, h] = rect(tradeItem(trade, p));
      ctx.fillStyle = css(pal.bg);
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = css(pal.accent);
      ctx.fillRect(x, y + h * 0.9, w, h * 0.1);
      ctx.fillStyle = css(pal.fg);
      ctx.textAlign = 'center';
      fitText(ctx, tr.ckb(key), x + w / 2, y + h * 0.36, h * 0.52, w - 16, 700, true);
      ctx.textAlign = 'left';
      fitText(ctx, tr.en(key), x + 8, y + h * 0.75, h * 0.2, w / 2 - 12, 600, false);
      ctx.textAlign = 'right';
      fitText(ctx, tr.ar(key), x + w - 8, y + h * 0.75, h * 0.22, w / 2 - 12, 600, true);
    });
  }
  for (const ad of ADS) {
    const key = `worldSigns.ad.${ad}`;
    const pal = cfg.adPalettes[ad];
    const [x, y, w, h] = rect(adItem(ad));
    ctx.fillStyle = css(pal.bg);
    ctx.fillRect(x, y, w, h);
    // A plain emblem (a sun disc) on the left, the words on the right: original artwork, no brand.
    ctx.fillStyle = css(pal.accent);
    ctx.beginPath();
    ctx.arc(x + h * 0.55, y + h / 2, h * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(x, y + h * 0.92, w, h * 0.08);
    ctx.fillStyle = css(pal.fg);
    const tx = x + h * 1.1;
    const tw = w - h * 1.1 - 24;
    ctx.textAlign = 'right';
    fitText(ctx, tr.ckb(key), x + w - 24, y + h * 0.34, h * 0.36, tw, 800, true);
    fitText(ctx, tr.ar(key), x + w - 24, y + h * 0.66, h * 0.17, tw, 600, true);
    ctx.textAlign = 'left';
    fitText(ctx, tr.en(key), tx, y + h * 0.83, h * 0.13, tw, 600, false);
  }
  for (let i = 0; i < cfg.plates.count; i++) {
    const [x, y, w, h] = rect(plateItem(i));
    ctx.fillStyle = css(cfg.plates.bg);
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = css(cfg.plates.fg);
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 4, y + 4, w - 8, h - 8); // clear of the gutter
    const band = cfg.plates.bands[i % cfg.plates.bands.length] ?? cfg.plates.fg;
    ctx.fillStyle = css(band);
    ctx.fillRect(x + w - h * 1.1, y + 6, h * 1.1 - 6, h - 12);
    ctx.fillStyle = css(cfg.plates.bg);
    ctx.textAlign = 'center';
    fitText(ctx, tr.ckb('worldSigns.plateRegion'), x + w - h * 0.55, y + h * 0.36, h * 0.3, h, 700, true);
    fitText(ctx, tr.en('worldSigns.plateRegion'), x + w - h * 0.55, y + h * 0.72, h * 0.2, h, 700, false);
    ctx.fillStyle = css(cfg.plates.fg);
    fitText(ctx, plateNumber(i), x + (w - h * 1.1) / 2, y + h * 0.52, h * 0.62, w - h * 1.1 - 16, 700, false);
  }
}

export interface SignAtlas {
  readonly texture: CanvasTexture | null;
  /** Shop signs and billboards: lit from inside at night through `NIGHT.signGlow`. */
  readonly signMaterial: MeshStandardNodeMaterial;
  /** Licence plates on cars (not lit). */
  readonly plateMaterial: MeshStandardMaterial;
}

let atlas: SignAtlas | null = null;

/** The one world-sign atlas, drawn on first use; without a DOM (unit tests) the materials are plain. */
export function signAtlas(cfg: WorldSignsConfig = WORLD_SIGNS): SignAtlas {
  if (atlas) return atlas;
  const plateMaterial = new MeshStandardMaterial({ name: 'plates', roughness: 0.6, metalness: 0 });
  const signMaterial = new MeshStandardNodeMaterial({ name: 'world_signs', roughness: 0.7 });
  if (typeof document === 'undefined') {
    atlas = { texture: null, signMaterial, plateMaterial };
    return atlas;
  }
  const [cw, ch] = cfg.atlas.cellPx;
  const canvas = document.createElement('canvas');
  canvas.width = SIGN_LAYOUT.cols * cw;
  canvas.height = SIGN_LAYOUT.rows * ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('world sign atlas: no 2D canvas context');
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  const draw = (): void => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawAtlas(ctx, SIGN_LAYOUT, cfg);
    tex.needsUpdate = true;
  };
  draw();
  // The bundled fonts may still be loading: redraw once they are in so Arabic script shapes with Noto Sans Arabic.
  Promise.all([document.fonts.load(`700 32px "Noto Sans Arabic"`), document.fonts.load(`500 32px Roboto`)]).then(
    draw,
    (err: unknown) => console.error('world sign fonts failed to load; signs keep the fallback font', err),
  );
  plateMaterial.map = tex;
  signMaterial.colorNode = texture(tex);
  // Lit only while the sign's shop is open: the shader twin of `signOpen`.
  const hours = attribute('signHours', 'vec2');
  const afterOpen = step(hours.x, NIGHT.hour);
  const beforeClose = float(1).sub(step(hours.y, NIGHT.hour));
  const open = select(hours.x.lessThanEqual(hours.y), afterOpen.mul(beforeClose), max(afterOpen, beforeClose));
  signMaterial.emissiveNode = texture(tex).rgb.mul(NIGHT.signGlow.mul(cfg.glow).mul(open));
  atlas = { texture: tex, signMaterial, plateMaterial };
  return atlas;
}
