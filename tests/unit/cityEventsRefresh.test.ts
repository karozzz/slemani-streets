import { afterEach, describe, expect, it, vi } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { CityEvents } from '../../src/game/world/CityEvents';

// The flag texture draws on a 2D canvas: a no-op context is enough here.
const ctx = new Proxy({}, { get: () => () => undefined });
vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });

afterEach(() => vi.useRealTimers());

describe('CityEvents.refresh', () => {
  it('shows Newroz night props on a scrubbed hour without a sim step, and dispose removes them', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 21, 12));
    const parent = new Group();
    const events = new CityEvents(
      parent,
      new MeshBasicMaterial(),
      () => ({ x: 0, z: 0 }),
      () => 0,
      [],
      'low',
    );
    events.refresh(12, 0, 0);
    expect(events.events.map((e) => e.id)).not.toContain('newroz_night');
    events.refresh(21, 0, 0);
    expect(events.events.map((e) => e.id)).toContain('newroz_night');
    const root = parent.getObjectByName('city_events');
    expect(root?.getObjectByName('newroz_bulbs')?.visible).toBe(true);
    events.dispose();
    expect(parent.getObjectByName('city_events')).toBeUndefined();
  });
});
