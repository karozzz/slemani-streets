import { it } from 'vitest';
import { main } from '../../tools/landmarks/walkcheck.ts';

// Not a unit test: runs the landmark walk check on demand (WALK="<id>… | --all"), skipped in `npm test`.
const ids = process.env.WALK?.split(/\s+/).filter(Boolean) ?? [];
it.skipIf(ids.length === 0)('landmark walk check', () => main(ids), 6 * 60 * 60 * 1000);
