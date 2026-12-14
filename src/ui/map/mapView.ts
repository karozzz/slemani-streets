/**
 * 2D map camera: world metres (x east, z south) ↔ screen pixels, with zoom (px per metre) and rotation
 * (the minimap turns with the player's view). Pure; unit-tested.
 */
export interface MapView {
  /** World point at the centre of the screen. */
  readonly cx: number;
  readonly cz: number;
  /** Screen pixels per metre. */
  readonly zoom: number;
  /** Radians, canvas rotation applied around the centre (0 = north up). */
  readonly rotation: number;
  readonly width: number;
  readonly height: number;
}

export interface Bounds {
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
}

export function worldToScreen(v: MapView, x: number, z: number): { sx: number; sy: number } {
  const dx = (x - v.cx) * v.zoom;
  const dz = (z - v.cz) * v.zoom;
  const c = Math.cos(v.rotation);
  const s = Math.sin(v.rotation);
  return { sx: v.width / 2 + dx * c - dz * s, sy: v.height / 2 + dx * s + dz * c };
}

export function screenToWorld(v: MapView, sx: number, sy: number): { x: number; z: number } {
  const dx = sx - v.width / 2;
  const dy = sy - v.height / 2;
  const c = Math.cos(v.rotation);
  const s = Math.sin(v.rotation);
  return { x: v.cx + (dx * c + dy * s) / v.zoom, z: v.cz + (-dx * s + dy * c) / v.zoom };
}

/** Zoom that fits the whole bounds on screen (with a small margin). */
export function fitZoom(b: Bounds, width: number, height: number): number {
  return Math.min(width / (b.maxX - b.minX), height / (b.maxZ - b.minZ)) * 0.95;
}

/** Keeps the view centre inside the bounds. */
export function clampView(v: MapView, b: Bounds): MapView {
  return { ...v, cx: Math.max(b.minX, Math.min(b.maxX, v.cx)), cz: Math.max(b.minZ, Math.min(b.maxZ, v.cz)) };
}

/** Zooms by `factor` keeping the world point under (sx, sy) fixed on screen. */
export function zoomAt(v: MapView, sx: number, sy: number, factor: number, minZoom: number, maxZoom: number): MapView {
  const zoom = Math.max(minZoom, Math.min(maxZoom, v.zoom * factor));
  const before = screenToWorld(v, sx, sy);
  const next = { ...v, zoom };
  const after = screenToWorld(next, sx, sy);
  return { ...next, cx: v.cx + before.x - after.x, cz: v.cz + before.z - after.z };
}

/** Pans by a screen-space drag (dx, dy pixels). */
export function panBy(v: MapView, dx: number, dy: number): MapView {
  const a = screenToWorld(v, v.width / 2, v.height / 2);
  const b = screenToWorld(v, v.width / 2 - dx, v.height / 2 - dy);
  return { ...v, cx: v.cx + (b.x - a.x), cz: v.cz + (b.z - a.z) };
}

/** Minimap radius in metres for a speed (m/s): zooms out smoothly as the car speeds up. */
export function minimapRadius(speed: number, rest: number, fast: number, fullSpeed: number): number {
  const t = Math.max(0, Math.min(1, Math.abs(speed) / fullSpeed));
  return rest + (fast - rest) * t * t * (3 - 2 * t);
}

/** Clamps a screen point to a circle around the centre (minimap rim blips). */
export function clampToCircle(
  sx: number,
  sy: number,
  cx: number,
  cy: number,
  r: number,
): { sx: number; sy: number; inside: boolean } {
  const dx = sx - cx;
  const dy = sy - cy;
  const d = Math.hypot(dx, dy);
  if (d <= r) return { sx, sy, inside: true };
  return { sx: cx + (dx / d) * r, sy: cy + (dy / d) * r, inside: false };
}

/**
 * The value a distance label shows: tens of metres below 1 km (so 996 m reads "1.0 km", not "1000 m"), above that
 * 100 + tenths of a kilometre. Equal steps mean an equal label.
 */
export function distanceStep(m: number): number {
  const tens = Math.round(m / 10);
  return tens < 100 ? tens : 100 + Math.round(m / 100);
}
