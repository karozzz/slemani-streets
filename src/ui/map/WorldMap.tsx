import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LANDMARK_PLACES, MAP_STYLE, PLACE_COLORS, type MapPlace } from '../../content/map';

/** The Landmarks tab exists only where landmark markers are placed (not yet in every city). */
const MAP_TABS = LANDMARK_PLACES.length > 0 ? (['landmarks', 'places'] as const) : (['places'] as const);
import { gameCommands, gameStore, liveBlips, livePose, type MapPoint } from '../../game/state/GameStore';
import { formatDistance } from '../hud/Minimap';
import { useGameStore } from '../hooks/useGameStore';
import i18next from 'i18next';
import { loadCityMap, type LoadedMap } from './cityMap';
import { drawBlip, drawPlayerArrow, drawWaypoint } from './drawMap';
import { drawOverlays } from './overlays';
import { drawRoute } from './drawRoute';
import { routePlannerFor } from './RoutePlanner';
import { clampView, fitZoom, panBy, screenToWorld, worldToScreen, zoomAt, type Bounds, type MapView } from './mapView';
import {
  drawLabels,
  drawLandmarkLabels,
  drawMapView,
  drawPlaces,
  layoutLandmarkLabels,
  placesInWorld,
  LANDMARK_SCALE,
  type PlacedLabel,
  type PlacedPlace,
} from './renderMap';
import { handleArrowKey } from '../onboarding/nav';
import { makeProjection } from '../../engine/geo/projection';
import { MAP_LABELS } from '../../content/mapLabels';
import { useReturnFocus } from '../hooks/useReturnFocus';

interface Selection extends MapPoint {
  /** Translation key of the picked place, or null for a free point. */
  readonly labelKey: string | null;
  /** The picked place when it is a landmark: fast travel then lands on foot at its viewing spot. */
  readonly landmark?: MapPlace;
}

const isRtl = (lang: string): boolean => lang === 'ckb' || lang === 'ar';

/** Selection for a place blip, list row or name. */
const placeSelection = (p: PlacedPlace): Selection => ({
  x: p.x,
  z: p.z,
  labelKey: p.place.nameKey,
  ...(p.place.landmark ? { landmark: p.place } : {}),
});

/** Map legend rows: translation key and MAP_STYLE colour, read at render (the colour-blind palette rewrites it). */
const LEGEND = [
  { key: 'map.legendObjective', color: 'objective' },
  { key: 'map.legendJob', color: 'job' },
  { key: 'map.legendWaypoint', color: 'waypoint' },
  { key: 'map.legendYou', color: 'player' },
  { key: 'map.legendEnemy', color: 'enemy' },
] as const;

/** Initial view width in metres around the player. */
const OPEN_SPAN_M = 3200;
/** Click distance (px) that snaps to a place blip. */
const PICK_PX = 16;

/**
 * Full-screen city map (M / tap the minimap): drag to pan, wheel or pinch to zoom, pick a place or any point,
 * then set a waypoint or fast travel there. The game is paused while it is open.
 */
export function WorldMap() {
  useReturnFocus();
  const { t, i18n } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<MapView | null>(null);
  const dataRef = useRef<LoadedMap | null>(null);
  const dirty = useRef(true);
  const selectionRef = useRef<Selection | null>(null);
  const labelsRef = useRef<PlacedLabel[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const travelRef = useRef<HTMLButtonElement>(null);
  const sideRef = useRef<HTMLElement>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [tab, setTab] = useState<'landmarks' | 'places'>(MAP_TABS[0]);
  const [failed, setFailed] = useState(false);
  const waypoint = useGameStore((s) => s.waypoint);
  const missionTarget = useGameStore((s) => s.missionTarget);
  const origin = useGameStore((s) => s.origin);
  const bounds = useGameStore((s) => s.bounds);
  const mapUrl = useGameStore((s) => s.mapUrl);
  const attribution = useGameStore((s) => s.attribution);
  const places = origin ? placesInWorld(origin) : [];

  const select = useCallback((sel: Selection | null) => {
    selectionRef.current = sel;
    dirty.current = true;
    setSelection(sel);
  }, []);

  const centerOn = useCallback((x: number, z: number) => {
    const v = viewRef.current;
    if (!v) return;
    viewRef.current = { ...v, cx: x, cz: z, zoom: Math.max(v.zoom, 0.35) };
    dirty.current = true;
  }, []);

  // Draw loop (only redraws when something changed).
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !bounds) return;
    let raf = 0;
    let alive = true;
    if (mapUrl) {
      loadCityMap(mapUrl)
        .then((d) => {
          if (!alive) return;
          dataRef.current = d;
          dirty.current = true;
          // The GPS line appears once the road graph is in.
          void d.routeGraph.then(() => {
            dirty.current = true;
          });
        })
        .catch(() => alive && setFailed(true));
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const draw = (): void => {
      raf = requestAnimationFrame(draw);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w === 0 || h === 0) return;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        dirty.current = true;
      }
      let v = viewRef.current;
      if (!v || v.width !== w || v.height !== h) {
        v = v
          ? { ...v, width: w, height: h }
          : {
              cx: livePose.x,
              cz: livePose.z,
              zoom: Math.max(fitZoom(bounds, w, h), w / OPEN_SPAN_M),
              rotation: 0,
              width: w,
              height: h,
            };
        viewRef.current = v;
        dirty.current = true;
      }
      if (!dirty.current) return;
      dirty.current = false;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawMapView(ctx, dataRef.current, v, v.zoom >= MAP_STYLE.vectorZoom);
      const view = v;
      const toScreen = (x: number, z: number): { sx: number; sy: number } => worldToScreen(view, x, z);
      const onScreen = (sx: number, sy: number): boolean => sx > -20 && sy > -20 && sx < w + 20 && sy < h + 20;
      const placed = origin ? placesInWorld(origin) : [];
      drawPlaces(ctx, placed, toScreen, 6, onScreen);
      const rtl = isRtl(i18next.language);
      // Landmark names always show (thinned where they would collide); everything else gives way to them.
      // Names go where the map shows: not under the header, the credit line, the card, the tabs or the list (bottom sheet).
      const c = canvas.getBoundingClientRect();
      const taken = [
        rootRef.current?.querySelector('.world-map-bar'),
        rootRef.current?.querySelector('.world-map-attribution'),
        ...(sideRef.current?.children ?? []),
      ]
        .filter((el): el is Element => el instanceof Element)
        .map((el) => el.getBoundingClientRect())
        .map((r) => ({ l: r.left - c.left, t: r.top - c.top, r: r.right - c.left, b: r.bottom - c.top }));
      const landmarkLabels = layoutLandmarkLabels(
        ctx,
        placed,
        toScreen,
        (p) => i18next.t(p.place.nameKey),
        rtl,
        6 * LANDMARK_SCALE,
        { w, h },
        taken,
      );
      labelsRef.current = landmarkLabels;
      // The map redraws only when moved (the game is paused behind it), so overlays draw without motion here.
      const overlayIds = drawOverlays({
        ctx,
        surface: 'map',
        view,
        rimPx: Number.POSITIVE_INFINITY,
        now: performance.now(),
        reducedMotion: true,
      });
      canvas.dataset.overlays = overlayIds;
      // Other place names (from 0.12) come next, then street and district names where there is room.
      const placeNames: Array<{ text: string; x: number; y: number }> = [];
      if (v.zoom > 0.12) {
        ctx.font = '600 13px "Noto Sans Arabic", system-ui, sans-serif';
        for (const p of placed) {
          if (p.place.landmark) continue;
          const s = toScreen(p.x, p.z);
          if (!onScreen(s.sx, s.sy)) continue;
          const text = i18next.t(p.place.nameKey);
          const half = ctx.measureText(text).width / 2 + 3;
          const box = { l: s.sx - half, t: s.sy + 8, r: s.sx + half, b: s.sy + 26 };
          if (taken.some((o) => box.l < o.r && o.l < box.r && box.t < o.b && o.t < box.b)) continue;
          taken.push(box);
          placeNames.push({ text, x: s.sx, y: s.sy + 9 });
        }
      }
      drawLabels(ctx, MAP_LABELS, toScreen, v.zoom, i18next.language, { w, h }, taken);
      ctx.font = '600 13px "Noto Sans Arabic", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgb(10 14 18 / 85%)';
      ctx.fillStyle = '#f6f1e7';
      for (const n of placeNames) {
        ctx.strokeText(n.text, n.x, n.y);
        ctx.fillText(n.text, n.x, n.y);
      }
      drawLandmarkLabels(ctx, landmarkLabels, rtl);
      const st = gameStore.getState();
      const routeGoal = st.waypoint ?? st.missionTarget;
      if (dataRef.current && routeGoal) {
        const route = routePlannerFor(dataRef.current).update(
          performance.now(),
          livePose.x,
          livePose.z,
          routeGoal,
          gameStore.getState().mode === 'drive',
        );
        if (route) {
          drawRoute(
            ctx,
            route,
            view,
            livePose.x,
            livePose.z,
            st.waypoint ? MAP_STYLE.waypoint : MAP_STYLE.route.objective,
            MAP_STYLE.route.mapPx,
            MAP_STYLE.route.alpha,
          );
        }
      }
      for (const g of st.giverBlips) {
        const s = toScreen(g.x, g.z);
        if (onScreen(s.sx, s.sy)) drawBlip(ctx, s.sx, s.sy, 7, MAP_STYLE.job);
      }
      const wp = st.waypoint;
      if (wp) {
        const s = toScreen(wp.x, wp.z);
        drawWaypoint(ctx, s.sx, s.sy, 9, MAP_STYLE.waypoint);
      }
      if (st.missionTarget) {
        const s = toScreen(st.missionTarget.x, st.missionTarget.z);
        drawWaypoint(ctx, s.sx, s.sy, 9, MAP_STYLE.objective);
      }
      for (const e of liveBlips.enemies) {
        const s = toScreen(e.x, e.z);
        if (onScreen(s.sx, s.sy)) drawBlip(ctx, s.sx, s.sy, 5, MAP_STYLE.enemy);
      }
      const sel = selectionRef.current;
      if (sel) {
        const s = toScreen(sel.x, sel.z);
        ctx.beginPath();
        ctx.arc(s.sx, s.sy, 14, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#e2a53a';
        ctx.stroke();
      }
      const me = toScreen(livePose.x, livePose.z);
      ctx.save();
      ctx.translate(me.sx, me.sy);
      ctx.rotate(-livePose.heading);
      drawPlayerArrow(ctx, 11, MAP_STYLE.player);
      ctx.restore();
    };
    raf = requestAnimationFrame(draw);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [bounds, origin, mapUrl]);

  // Waypoint, objective or language changes redraw.
  useEffect(() => {
    dirty.current = true;
  }, [waypoint, missionTarget, i18n.language, selection, tab]);

  // Arrow keys move between the map's buttons and lists; the front door's gamepad nav (on while the map is open)
  // turns the d-pad / stick, A and B into the same keys.
  useEffect(() => {
    // Focus moves in on open, as in every other dialog: otherwise Tab walks the HUD behind the map.
    rootRef.current?.querySelector('button')?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (rootRef.current) handleArrowKey(rootRef.current, e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Pointer pan / pinch zoom / click to pick; wheel zoom.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bounds) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinch = 0;
    const local = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const limits = (): [number, number] => {
      const v = viewRef.current;
      return [v ? fitZoom(bounds, v.width, v.height) * 0.8 : 0.02, MAP_STYLE.maxZoom];
    };
    const update = (v: MapView): void => {
      viewRef.current = clampView(v, bounds as Bounds);
      dirty.current = true;
    };
    const onDown = (e: PointerEvent): void => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) moved = 0;
      if (pointers.size === 2) {
        const [a, b] = Array.from(pointers.values()) as [{ x: number; y: number }, { x: number; y: number }];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const onMove = (e: PointerEvent): void => {
      const prev = pointers.get(e.pointerId);
      const v = viewRef.current;
      if (!prev || !v) return;
      const p = local(e);
      pointers.set(e.pointerId, p);
      if (pointers.size === 1) {
        moved += Math.hypot(p.x - prev.x, p.y - prev.y);
        update(panBy(v, p.x - prev.x, p.y - prev.y));
      } else if (pointers.size === 2) {
        moved = Infinity;
        const [a, b] = Array.from(pointers.values()) as [{ x: number; y: number }, { x: number; y: number }];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && d > 0) {
          const [min, max] = limits();
          update(zoomAt(v, (a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch, min, max));
        }
        pinch = d;
      }
    };
    const onUp = (e: PointerEvent): void => {
      const had = pointers.delete(e.pointerId);
      if (!had || pointers.size > 0 || moved > 6) return;
      const v = viewRef.current;
      if (!v) return;
      const p = local(e);
      let best: PlacedPlace | null = null;
      let bestD = PICK_PX;
      for (const pl of origin ? placesInWorld(origin) : []) {
        const s = worldToScreen(v, pl.x, pl.z);
        // Landmark markers are bigger, so they catch taps from a little further.
        const d = Math.hypot(s.sx - p.x, s.sy - p.y) - (pl.place.landmark ? 6 : 0);
        if (d < bestD) {
          best = pl;
          bestD = d;
        }
      }
      // A tap on a landmark's name picks the landmark too.
      best ??=
        labelsRef.current.find((l) => p.x >= l.box.l && p.x <= l.box.r && p.y >= l.box.t && p.y <= l.box.b)?.place ??
        null;
      if (best) select(placeSelection(best));
      else {
        // A tap on open ground is a waypoint straight away (the card can still clear it or fast-travel there).
        const at = screenToWorld(v, p.x, p.y);
        select({ ...at, labelKey: null });
        gameCommands.setWaypoint({ x: at.x, z: at.z });
      }
    };
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const v = viewRef.current;
      if (!v) return;
      const p = local(e);
      const [min, max] = limits();
      update(zoomAt(v, p.x, p.y, Math.exp(-e.deltaY * 0.0015), min, max));
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    const onCancel = (e: PointerEvent): void => {
      pointers.delete(e.pointerId);
    };
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [bounds, origin, select]);

  const zoomButton = (factor: number): void => {
    const v = viewRef.current;
    if (!v || !bounds) return;
    viewRef.current = zoomAt(
      v,
      v.width / 2,
      v.height / 2,
      factor,
      fitZoom(bounds, v.width, v.height) * 0.8,
      MAP_STYLE.maxZoom,
    );
    dirty.current = true;
  };

  const lng = i18n.language;
  const selName = selection ? (selection.labelKey ? t(selection.labelKey) : t('map.pickedPoint')) : '';
  const selDist = selection ? formatDistance(Math.hypot(selection.x - livePose.x, selection.z - livePose.z), lng) : '';
  const travel = (): void => {
    if (!selection) return;
    const lm = selection.landmark?.landmark;
    if (lm && origin) {
      const at = makeProjection(origin).toLocal(lm.view.lat, lm.view.lon);
      gameCommands.fastTravel(at, selection.labelKey, lm.view.heading, lm.view.pitch);
    } else gameCommands.fastTravel({ x: selection.x, z: selection.z }, selection.labelKey);
  };
  /** List row picked: centre on it; from the keyboard or a gamepad, go straight on to its Fast travel button. */
  const pickRow = (p: PlacedPlace, fromKeys: boolean): void => {
    centerOn(p.x, p.z);
    select(placeSelection(p));
    if (fromKeys) requestAnimationFrame(() => travelRef.current?.focus());
  };
  const selIsWaypoint =
    selection !== null && waypoint !== null && Math.hypot(selection.x - waypoint.x, selection.z - waypoint.z) < 1;

  return (
    <div
      ref={rootRef}
      className="world-map"
      role="dialog"
      aria-modal="true"
      aria-label={t('map.title')}
      data-testid="world-map"
    >
      <canvas ref={canvasRef} className="world-map-canvas" data-testid="world-map-canvas" />
      {(failed || !mapUrl) && <p className="world-map-failed">{t('map.unavailable')}</p>}
      <header className="world-map-bar">
        <h2>{t('map.title')}</h2>
        <p className="world-map-hint">{t('map.hint')}</p>
        <div className="world-map-zoom">
          <button type="button" onClick={() => zoomButton(1.5)} aria-label={t('map.zoomIn')}>
            +
          </button>
          <button type="button" onClick={() => zoomButton(1 / 1.5)} aria-label={t('map.zoomOut')}>
            −
          </button>
          <button type="button" onClick={() => centerOn(livePose.x, livePose.z)}>
            {t('map.me')}
          </button>
        </div>
        <button
          type="button"
          className="world-map-close"
          data-testid="map-close"
          onClick={() => gameCommands.setMapOpen(false)}
        >
          {t('map.close')}
        </button>
      </header>
      <aside ref={sideRef} className="world-map-side">
        {selection && (
          <section className="world-map-card" data-testid="map-selection">
            <h3>{selName}</h3>
            <p>{t('map.distance', { value: selDist })}</p>
            <div className="world-map-actions">
              <button ref={travelRef} type="button" className="primary" data-testid="fast-travel" onClick={travel}>
                {selection.landmark ? t('map.landmarkTravel') : t('map.fastTravel')}
              </button>
              <button
                type="button"
                data-testid="set-waypoint"
                onClick={() => gameCommands.setWaypoint(selIsWaypoint ? null : { x: selection.x, z: selection.z })}
              >
                {selIsWaypoint ? t('map.clearWaypoint') : t('map.setWaypoint')}
              </button>
            </div>
          </section>
        )}
        <div className="world-map-tabs" role="tablist" aria-label={t('map.places')}>
          {MAP_TABS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`map-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="map-tab-list"
              data-testid={`map-tab-${id}`}
              onClick={() => setTab(id)}
            >
              {t(id === 'landmarks' ? 'map.landmarks' : 'map.places')}
            </button>
          ))}
        </div>
        <ul className="world-map-places" id="map-tab-list" role="tabpanel" aria-labelledby={`map-tab-${tab}`}>
          {tab === 'places' && missionTarget && (
            <li>
              <button
                type="button"
                data-testid="map-objective"
                onClick={() => {
                  centerOn(missionTarget.x, missionTarget.z);
                  select({ x: missionTarget.x, z: missionTarget.z, labelKey: 'map.objective' });
                }}
              >
                <span className="dot" style={{ background: MAP_STYLE.objective }} aria-hidden="true" />
                {t('map.objective')}
              </button>
            </li>
          )}
          {places
            .filter((p) => tab === 'places' || p.place.landmark)
            .map((p) => (
              <li key={p.place.id}>
                <button
                  type="button"
                  data-testid={`${tab === 'landmarks' ? 'landmark' : 'place'}-${p.place.id}`}
                  aria-current={selection?.labelKey === p.place.nameKey ? 'true' : undefined}
                  onClick={(e) => pickRow(p, e.detail === 0)}
                >
                  <span
                    className={p.place.landmark ? 'dot landmark' : 'dot'}
                    style={{ background: PLACE_COLORS[p.place.kind] }}
                    aria-hidden="true"
                  />
                  {t(p.place.nameKey)}
                </button>
              </li>
            ))}
        </ul>
        <ul className="world-map-places world-map-legend" data-testid="map-legend">
          {LEGEND.map((item) => (
            <li key={item.key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.75rem' }}>
              <span className="dot" style={{ background: MAP_STYLE[item.color] }} aria-hidden="true" />
              {t(item.key)}
            </li>
          ))}
        </ul>
      </aside>
      <p className="world-map-attribution">
        {t('credits.data')}: <span dir="ltr">{attribution.slice(0, 2).join(' · ')}</span>
      </p>
    </div>
  );
}
