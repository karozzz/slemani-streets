import { memo, useEffect, useRef } from 'react';
import i18next from 'i18next';
import { useTranslation } from 'react-i18next';
import { MAP_STYLE } from '../../content/map';
import { gameCommands, gameStore, liveBlips, livePose } from '../../game/state/GameStore';
import { formatNumber } from '../i18n';
import { loadCityMap, type LoadedMap } from '../map/cityMap';
import { drawRoute } from '../map/drawRoute';
import { routePlannerFor, type ActiveRoute } from '../map/RoutePlanner';
import { drawBlip, drawPlayerArrow, drawWaypoint } from '../map/drawMap';
import { clampToCircle, distanceStep, minimapRadius, worldToScreen, type MapView } from '../map/mapView';
import { drawMapView, drawPlaces, placesInWorld } from '../map/renderMap';
import { RoadLayer } from '../map/roadLayer';
import { pickStreetName, streetAt } from '../map/streetName';
import { drawOverlays } from '../map/overlays';

/** Redraw interval (ms): 20 Hz is plenty for a radar and keeps its road drawing off the frame budget. */
const FRAME_MS = 50;
/** Wait before trying again after the map failed to load. */
const RETRY_MS = 10_000;

/** Distance label: metres under 1 km, else kilometres with one decimal. */
export function formatDistance(m: number, lng: string): string {
  const rounded = distanceStep(m);
  return rounded < 100
    ? i18next.t('map.metres', { value: formatNumber(rounded * 10, lng) })
    : i18next.t('map.kilometres', { value: formatNumber(m / 1000, lng, 1) });
}

/**
 * Round radar in the corner: turns with the camera, zooms out with speed, shows places, the waypoint (pinned to
 * the rim when off-screen) and north. Draws imperatively from `livePose`; React renders it once.
 */
export const Minimap = memo(function Minimap() {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const distRef = useRef<HTMLSpanElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const streetRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let data: LoadedMap | null = null;
    let raf = 0;
    let last = 0;
    let alive = true;
    let tinted = false;
    // Last distance label shown (see below).
    let distKey = NaN;
    let distLng = '';
    // North badge label and its radius (looked up and re-measured only when the language changes).
    let northText = '';
    let northR = 8;
    // Street under the player (name index, -1 none) and the language it was written in.
    let street = -1;
    let streetLng = '';
    const layer = new RoadLayer();
    let retry: ReturnType<typeof setTimeout> | null = null;
    // Keeps trying (a phone that was offline for a moment) until the map is in.
    const load = (): void => {
      const url = gameStore.getState().mapUrl;
      if (!url) return;
      loadCityMap(url)
        .then((d) => {
          if (alive) data = d;
        })
        .catch((err: unknown) => {
          console.warn('map failed, retrying', err);
          if (alive) retry = setTimeout(load, RETRY_MS);
        });
    };
    load();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    // The overlays that drew last frame (probes read `data-overlays`; written only on change).
    let drawn = '';
    const draw = (now: number): void => {
      raf = requestAnimationFrame(draw);
      if (now - last < FRAME_MS || !livePose.valid) return;
      last = now;
      const size = canvas.clientWidth;
      if (size === 0) return;
      if (canvas.width !== Math.round(size * dpr)) {
        canvas.width = Math.round(size * dpr);
        canvas.height = Math.round(size * dpr);
      }
      const radiusPx = size / 2;
      const [rest, fast] = MAP_STYLE.minimapRadiusM;
      const view: MapView = {
        cx: livePose.x,
        cz: livePose.z,
        zoom: radiusPx / minimapRadius(livePose.speed, rest, fast, MAP_STYLE.minimapZoomSpeed),
        rotation: livePose.yaw,
        width: size,
        height: size,
      };
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.beginPath();
      ctx.arc(radiusPx, radiusPx, radiusPx - 1, 0, Math.PI * 2);
      ctx.clip();
      if (data) layer.draw(ctx, data, view, dpr);
      else drawMapView(ctx, data, view, true);
      const s = gameStore.getState();
      showStreet(s);
      const wp = s.waypoint;
      const mt = s.missionTarget;
      const goal = wp ?? mt;
      let route: ActiveRoute | null = null;
      if (data) {
        route = routePlannerFor(data).update(now, livePose.x, livePose.z, goal, s.mode === 'drive');
        if (route && goal) {
          drawRoute(
            ctx,
            route,
            view,
            livePose.x,
            livePose.z,
            wp ? MAP_STYLE.waypoint : MAP_STYLE.route.objective,
            MAP_STYLE.route.minimapPx,
            MAP_STYLE.route.alpha,
          );
        }
      }
      const toScreen = (x: number, z: number): { sx: number; sy: number } => worldToScreen(view, x, z);
      if (s.origin) {
        drawPlaces(
          ctx,
          placesInWorld(s.origin),
          toScreen,
          4,
          (sx, sy) => Math.hypot(sx - radiusPx, sy - radiusPx) < radiusPx - 6,
        );
      }
      const ids = drawOverlays({ ctx, surface: 'radar', view, rimPx: radiusPx, now, reducedMotion: motion.matches });
      ctx.restore();
      const wrap = wrapRef.current;
      if (wrap && ids !== drawn) {
        drawn = ids;
        wrap.dataset.overlays = ids;
        wrap.dataset.searching = String(ids.split(' ').includes('searchCircle'));
      }

      // Rim, north marker, waypoint, player.
      ctx.beginPath();
      ctx.arc(radiusPx, radiusPx, radiusPx - 1.5, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgb(10 14 18 / 85%)';
      ctx.stroke();
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const northNow = i18next.t('map.northShort');
      if (northNow !== northText) {
        northText = northNow;
        northR = Math.max(8, ctx.measureText(northText).width / 2 + 3);
      }
      const northLabel = northText;
      const n = worldToScreen(view, view.cx, view.cz - 1e5);
      const north = clampToCircle(n.sx, n.sy, radiusPx, radiusPx, radiusPx - northR - 1);
      ctx.beginPath();
      ctx.arc(north.sx, north.sy, northR, 0, Math.PI * 2);
      ctx.fillStyle = 'rgb(10 14 18 / 85%)';
      ctx.fill();
      ctx.fillStyle = '#f6f1e7';
      ctx.fillText(northLabel, north.sx, north.sy + 0.5);

      for (const g of s.giverBlips) {
        const p = toScreen(g.x, g.z);
        if (Math.hypot(p.sx - radiusPx, p.sy - radiusPx) < radiusPx - 6) drawBlip(ctx, p.sx, p.sy, 5, MAP_STYLE.job);
      }
      if (wp) {
        const p = toScreen(wp.x, wp.z);
        const c = clampToCircle(p.sx, p.sy, radiusPx, radiusPx, radiusPx - 8);
        drawWaypoint(ctx, c.sx, c.sy, c.inside ? 6 : 5, MAP_STYLE.waypoint);
      }
      if (mt) {
        const p = toScreen(mt.x, mt.z);
        const c = clampToCircle(p.sx, p.sy, radiusPx, radiusPx, radiusPx - 8);
        drawWaypoint(ctx, c.sx, c.sy, c.inside ? 6 : 5, MAP_STYLE.objective);
      }
      // Hostile crew: red blips over the objective, pinned to the rim when out of range.
      for (const e of liveBlips.enemies) {
        const p = toScreen(e.x, e.z);
        const c = clampToCircle(p.sx, p.sy, radiusPx, radiusPx, radiusPx - 6);
        drawBlip(ctx, c.sx, c.sy, c.inside ? 4 : 3, MAP_STYLE.enemy);
      }
      ctx.save();
      ctx.translate(radiusPx, radiusPx);
      ctx.rotate(view.rotation - livePose.heading);
      drawPlayerArrow(ctx, Math.max(7, size * 0.055), MAP_STYLE.player);
      ctx.restore();

      const dist = distRef.current;
      if (dist) {
        const metres = route ? route.remaining : goal ? Math.hypot(goal.x - livePose.x, goal.z - livePose.z) : 0;
        // Re-format only when the shown value (10 m / 0.1 km steps) or the language changes.
        const key = goal ? distanceStep(metres) : -1;
        if (key !== distKey || i18next.language !== distLng) {
          distKey = key;
          distLng = i18next.language;
          dist.textContent = goal ? formatDistance(metres, distLng) : '';
        }
        dist.hidden = !goal;
        const objectiveGoal = !wp && mt !== null;
        if (objectiveGoal !== tinted) {
          tinted = objectiveGoal;
          dist.style.color = objectiveGoal ? MAP_STYLE.objective : '';
        }
      }
    };
    const showStreet = (s: ReturnType<typeof gameStore.getState>): void => {
      const el = streetRef.current;
      if (!el || !data) return;
      const next = s.mapOpen ? -1 : streetAt(data.map, data.roads, livePose.x, livePose.z, street);
      if (next === street && i18next.language === streetLng) return;
      const changed = next !== street;
      street = next;
      streetLng = i18next.language;
      const text = pickStreetName(data.map.names?.[next], streetLng, (n) => i18next.t('map.streetNumber', { n }));
      el.textContent = text ?? '';
      el.hidden = !text;
      if (changed && text) {
        // Restart the fade-in for the new street.
        el.classList.remove('minimap-street-in');
        void el.offsetWidth;
        el.classList.add('minimap-street-in');
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      if (retry) clearTimeout(retry);
    };
  }, []);

  return (
    <div ref={wrapRef} className="minimap-wrap" data-testid="radar" data-searching="false">
      <button
        type="button"
        className="minimap"
        data-testid="minimap"
        aria-label={t('map.open')}
        title={t('map.open')}
        onClick={() => gameCommands.setMapOpen(true)}
      >
        <canvas ref={canvasRef} aria-hidden="true" />
      </button>
      <span ref={distRef} className="minimap-dist" data-testid="waypoint-distance" hidden />
      <span ref={streetRef} className="minimap-street" data-testid="street-name" dir="auto" hidden />
    </div>
  );
});
