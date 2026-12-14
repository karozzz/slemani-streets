import { z } from 'zod';

/** Named camera poses used for screenshots and the photo album (handoff §16). heading: compass degrees (0 = north). */
export const PhotoSpotSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  lat: z.number(),
  lon: z.number(),
  heightAboveGround: z.number().positive(),
  heading: z.number().min(0).max(360),
  pitch: z.number().min(-90).max(90),
});
export type PhotoSpot = z.infer<typeof PhotoSpotSchema>;

export const PHOTO_SPOTS: readonly PhotoSpot[] = z.array(PhotoSpotSchema).parse([
  { id: 'overview_north', lat: 35.5425, lon: 45.4385, heightAboveGround: 220, heading: 10, pitch: -12 },
  { id: 'sara_square', lat: 35.5556, lon: 45.4446, heightAboveGround: 30, heading: 315, pitch: -10 },
  { id: 'great_mosque', lat: 35.5568, lon: 45.4392, heightAboveGround: 45, heading: 40, pitch: -18 },
  { id: 'azadi_park', lat: 35.5605, lon: 45.4325, heightAboveGround: 60, heading: 345, pitch: -15 },
  { id: 'salim_street', lat: 35.555, lon: 45.43193, heightAboveGround: 22, heading: 50, pitch: -12 },
  { id: 'great_mosque_street', lat: 35.55732, lon: 45.44054, heightAboveGround: 7, heading: 350, pitch: 10 },
  { id: 'saray', lat: 35.5573, lon: 45.44364, heightAboveGround: 6, heading: 0, pitch: 2 },
  { id: 'amna_suraka', lat: 35.56143, lon: 45.42557, heightAboveGround: 30, heading: 0, pitch: -10 },
  { id: 'stadium', lat: 35.547, lon: 45.4289, heightAboveGround: 70, heading: 0, pitch: -22 },
  { id: 'bazaar', lat: 35.556, lon: 45.4413, heightAboveGround: 14, heading: 30, pitch: -14 },
  { id: 'grand_millennium', lat: 35.57039, lon: 45.40957, heightAboveGround: 30, heading: 300, pitch: 12 },
  { id: 'chavy_land', lat: 35.576, lon: 45.465, heightAboveGround: 45, heading: 40, pitch: -4 },
  { id: 'sarchnar', lat: 35.58, lon: 45.395, heightAboveGround: 50, heading: 315, pitch: -10 },
  { id: 'magma_square', lat: 35.57174, lon: 45.35345, heightAboveGround: 70, heading: 300, pitch: -25 },
  { id: 'magma_square_plaza', lat: 35.57245, lon: 45.35211, heightAboveGround: 1.7, heading: 14, pitch: 2 },
  { id: 'magma_square_entrance', lat: 35.57243, lon: 45.35335, heightAboveGround: 1.7, heading: 284, pitch: 8 },
  { id: 'majidi_mall', lat: 35.5675, lon: 45.3727, heightAboveGround: 40, heading: 205, pitch: -18 },
  { id: 'city_panorama', lat: 35.585, lon: 45.49, heightAboveGround: 260, heading: 235, pitch: -12 },
]);

export const DEFAULT_SPOT = 'sara_square';
