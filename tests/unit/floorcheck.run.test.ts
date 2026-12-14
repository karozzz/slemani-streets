import { it } from 'vitest';
import { main } from '../../tools/landmarks/floorcheck.ts';

// Not a unit test: collider-vs-drawn-floor grid on demand (FLOOR="<id>…", FLOOR_STEP=6), skipped in `npm test`.
const ids = process.env.FLOOR?.split(/\s+/).filter(Boolean) ?? [];
it.skipIf(ids.length === 0)('landmark floor check', () => main(ids, Number(process.env.FLOOR_STEP ?? 6)), 600_000);
