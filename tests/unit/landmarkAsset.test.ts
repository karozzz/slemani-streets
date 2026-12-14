import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { NodeIO, type Node } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { describe, expect, it } from 'vitest';
import { GRAND_MILLENNIUM, SLEMANI_LANDMARK_OVERRIDES } from '../../src/content/landmarkModels';
import {
  distanceToPolygonEdge,
  headingYaw,
  orientedFrame,
  pointInPolygon,
} from '../../src/game/world/LandmarkFootprint';

/** Vertex positions of a node's mesh in the file's own frame (the node transform undoes the quantization). */
function positions(node: Node): Array<[number, number, number]> {
  const m = node.getWorldMatrix();
  const pos = node.getMesh()?.listPrimitives()[0]?.getAttribute('POSITION');
  if (!pos) throw new Error(`${node.getName()}: no positions`);
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i < pos.getCount(); i++) {
    const [x, y, z] = pos.getElement(i, [0, 0, 0]) as [number, number, number];
    out.push([
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
    ]);
  }
  return out;
}

describe('hand-made landmark models (ADR-037)', () => {
  it('headingYaw turns a +z front to the compass heading', () => {
    for (const heading of [0, 90, 139, 180, 270]) {
      const yaw = headingYaw(heading);
      const rad = (heading * Math.PI) / 180;
      // +z rotated about +y by yaw is (sin yaw, cos yaw); a heading points along (sin, -cos) in x east / z south.
      expect(Math.sin(yaw)).toBeCloseTo(Math.sin(rad), 9);
      expect(Math.cos(yaw)).toBeCloseTo(-Math.cos(rad), 9);
    }
  });

  it('Grand Millennium asset: 150 m on its plot, landmark attributes, a street-level collider', async () => {
    const entry = SLEMANI_LANDMARK_OVERRIDES.find((o) => o.id === 'grand_millennium');
    if (!entry?.asset) throw new Error('grand_millennium has no asset');
    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const doc = await io.readBinary(new Uint8Array(gunzipSync(readFileSync(`public${entry.asset.url}`))));
    const nodes = doc.getRoot().listNodes();
    const model = nodes.find((n) => n.getName() === 'model');
    const collider = nodes.find((n) => n.getName() === 'collider');
    if (!model || !collider) throw new Error('model or collider node missing');

    const prim = model.getMesh()?.listPrimitives()[0];
    for (const name of ['POSITION', 'NORMAL', 'COLOR_0', '_SURFACE']) expect(prim?.getAttribute(name)).not.toBeNull();
    const triangles = (prim?.getIndices()?.getCount() ?? 0) / 3;
    expect(triangles).toBeGreaterThan(20_000);
    expect(triangles).toBeLessThan(90_000);

    const pts = positions(model);
    const ys = pts.map((p) => p[1]);
    expect(Math.max(...ys)).toBeCloseTo(GRAND_MILLENNIUM.height, 0);
    // The plinth reaches below the ground so sloping terrain leaves no gap.
    expect(Math.min(...ys)).toBeLessThan(-3);

    // Placed like the runtime does, everything above the podium stays over the mapped footprint (+ margin).
    const rect = orientedFrame(entry.footprint);
    const yaw = headingYaw(entry.asset.heading);
    let overhang = 0;
    for (const [x, y, z] of pts) {
      if (y < 12) continue;
      const wx = rect.cx + x * Math.cos(yaw) + z * Math.sin(yaw);
      const wz = rect.cz - x * Math.sin(yaw) + z * Math.cos(yaw);
      if (!pointInPolygon(wx, wz, entry.footprint)) {
        overhang = Math.max(overhang, distanceToPolygonEdge(wx, wz, entry.footprint));
      }
    }
    expect(overhang).toBeLessThan(entry.margin);

    // Lights glow, glass is flagged, nothing else is half glass.
    const surface = prim?.getAttribute('_SURFACE');
    let glass = 0;
    let lit = 0;
    for (let i = 0; i < (surface?.getCount() ?? 0); i++) {
      const s = surface?.getElement(i, [0, 0, 0]) as [number, number, number];
      expect(s[1] === 0 || s[1] === 1).toBe(true);
      glass += s[1];
      if (s[2] > 0) lit++;
    }
    expect(glass).toBeGreaterThan(1000);
    expect(lit).toBeGreaterThan(100);

    const shell = positions(collider);
    expect((collider.getMesh()?.listPrimitives()[0]?.getIndices()?.getCount() ?? 0) % 3).toBe(0);
    expect(shell.length).toBeGreaterThan(100);
    expect(Math.max(...shell.map((p) => p[1]))).toBeLessThan(12);
  });
});
