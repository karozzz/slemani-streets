import { describe, expect, it } from 'vitest';
import { MAP_STYLE, MapStyleSchema } from '../../src/content/map';
import type { MapView } from '../../src/ui/map/mapView';
import { layerServes, layerZoomFor, specFor } from '../../src/ui/map/roadLayer';

const STYLE = MAP_STYLE.minimapLayer;

function view(over: Partial<MapView> = {}): MapView {
  return { cx: 1000, cz: -500, zoom: 0.5, rotation: 0.3, width: 140, height: 140, ...over };
}

describe('minimap layer steps', () => {
  it('snaps a zoom to the nearest power of the step', () => {
    expect(layerZoomFor(1, 1.2)).toBeCloseTo(1, 12);
    expect(layerZoomFor(1.2, 1.2)).toBeCloseTo(1.2, 12);
    expect(layerZoomFor(1.3, 1.2)).toBeCloseTo(1.2, 12);
    expect(layerZoomFor(1.45, 1.2)).toBeCloseTo(1.44, 12);
  });

  it('makes a layer centred on the view that covers the margin around its radius', () => {
    const v = view();
    const spec = specFor(v, 2, STYLE);
    const stepZoom = layerZoomFor(v.zoom, STYLE.zoomStep);
    expect(spec.cx).toBe(v.cx);
    expect(spec.cz).toBe(v.cz);
    expect(spec.zoom).toBeCloseTo(stepZoom, 12);
    const radius = Math.hypot(v.width, v.height) / 2 / stepZoom;
    expect(spec.size / 2 / spec.zoom).toBeGreaterThanOrEqual(radius * STYLE.margin);
  });
});

describe('layerServes', () => {
  const v = view();
  const layer = specFor(v, 2, STYLE);

  it('serves the view it was made for, at any rotation', () => {
    expect(layerServes(layer, v, 2, STYLE)).toBe(true);
    for (let r = 0; r < 6.3; r += 0.7) expect(layerServes(layer, view({ rotation: r }), 2, STYLE)).toBe(true);
  });

  it('serves small moves and stops serving once the view reaches the edge', () => {
    const half = layer.size / 2 / layer.zoom;
    const radius = Math.hypot(v.width, v.height) / 2 / v.zoom;
    const room = half - radius;
    expect(layerServes(layer, view({ cx: v.cx + room * 0.9 }), 2, STYLE)).toBe(true);
    expect(layerServes(layer, view({ cx: v.cx - room * 0.9 }), 2, STYLE)).toBe(true);
    expect(layerServes(layer, view({ cz: v.cz + room * 1.05 }), 2, STYLE)).toBe(false);
    expect(layerServes(layer, view({ cx: v.cx + 5000 }), 2, STYLE)).toBe(false);
  });

  it('keeps serving through a small zoom change and rejects a big one', () => {
    expect(layerServes(layer, view({ zoom: v.zoom * 1.05 }), 2, STYLE)).toBe(true);
    expect(layerServes(layer, view({ zoom: v.zoom / 1.05 }), 2, STYLE)).toBe(true);
    expect(layerServes(layer, view({ zoom: v.zoom * STYLE.zoomStep ** 2 }), 2, STYLE)).toBe(false);
    expect(layerServes(layer, view({ zoom: v.zoom / STYLE.zoomStep ** 2 }), 2, STYLE)).toBe(false);
  });

  it('does not flip back and forth for a zoom sitting on a step boundary', () => {
    const edge = layer.zoom * Math.sqrt(STYLE.zoomStep);
    for (const z of [edge * 0.999, edge, edge * 1.001]) {
      expect(layerServes(layer, view({ zoom: z }), 2, STYLE)).toBe(true);
    }
  });

  it('is remade for another device pixel ratio or when there is no layer', () => {
    expect(layerServes(layer, v, 1, STYLE)).toBe(false);
    expect(layerServes(null, v, 2, STYLE)).toBe(false);
  });
});

describe('minimap layer settings', () => {
  it('validates', () => {
    expect(MapStyleSchema.safeParse(MAP_STYLE).success).toBe(true);
    expect(MapStyleSchema.safeParse({ ...MAP_STYLE, minimapLayer: { ...STYLE, zoomStep: 1 } }).success).toBe(false);
    expect(MapStyleSchema.safeParse({ ...MAP_STYLE, minimapLayer: { ...STYLE, hold: 0.2 } }).success).toBe(false);
  });
});
