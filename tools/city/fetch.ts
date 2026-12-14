import { fetchOsm } from './01-fetch-osm.ts';
import { fetchDem } from './02-fetch-dem.ts';

/** `npm run city:fetch` — download/cache map data and elevation only. */
const log = (m: string): void => console.log(m);
await Promise.all([fetchOsm(log), fetchDem(log)]);
