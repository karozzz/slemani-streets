import { z } from 'zod';

/**
 * Search circle on the radar and map (backlog G02): the police search area (`Heat.searchArea`) drawn as a ring.
 * Pomegranate red, dashed and (unless reduced motion) slowly pulsing, so it never relies on colour alone.
 */
export const SEARCH_CIRCLE = z
  .object({
    color: z.string(),
    /** Fill opacity inside the ring. */
    fillAlpha: z.number().min(0).max(1),
    /** Ring stroke (px) on the radar and the map; dash length (px). */
    lineRadarPx: z.number().positive(),
    lineMapPx: z.number().positive(),
    dashPx: z.number().positive(),
    /** Pulse period (s) of the ring's alpha. */
    pulseSeconds: z.number().positive(),
    /** Smallest drawn radius (px), so a zoomed-out ring stays visible; a ring wholly off the radar is pinned at its rim. */
    minRadiusPx: z.number().positive(),
    /** How long the one-time "Leave the circle" tip shows (s). */
    tipSeconds: z.number().positive(),
  })
  .parse({
    color: '#c0283f',
    fillAlpha: 0.22,
    lineRadarPx: 2,
    lineMapPx: 3,
    dashPx: 7,
    pulseSeconds: 1.6,
    minRadiusPx: 6,
    tipSeconds: 6,
  });
