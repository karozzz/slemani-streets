import { writeFileSync } from 'node:fs';
import { MAP_PLACES } from '../../src/content/map.ts';
import { proj } from './views.ts';
// temp: landmark arrival views in world coordinates for the video recorder
const out = MAP_PLACES.filter((p) => p.landmark).map((p) => {
  const v = p.landmark!.view;
  const w = proj.toLocal(v.lat, v.lon);
  const t = proj.toLocal(p.lat, p.lon);
  return { id: p.id, models: p.landmark!.models, x: w.x, z: w.z, heading: v.heading, pitch: v.pitch ?? 5, tx: t.x, tz: t.z };
});
writeFileSync(process.argv[2]!, JSON.stringify(out, null, 1));
console.log(out.length, out.map((o) => o.id).join(' '));
