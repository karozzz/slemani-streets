import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  Quaternion,
  Vector3,
  CircleGeometry,
  type Node,
} from 'three/webgpu';
import { attribute, cos, float, mix, positionLocal, pow, select, sin, smoothstep, time, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BONFIRE, type BonfireConfig } from '../../content/bonfire';
import { disposeObject } from '../../engine/render/disposeObject';
import type { TierId } from '../../engine/render/QualityTiers';
import { emberCount, ringPlacements, tonguePlacements } from './bonfireLayout';
import { hash2i } from './terrainTint';

type FloatNode = Node<'float'>;

/** Vertex colour (linear) written into every vertex of `geo`. */
function paint(geo: BufferGeometry, color: Color, shade: number): BufferGeometry {
  const n = geo.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([color.r * shade, color.g * shade, color.b * shade], i * 3);
  geo.setAttribute('color', new BufferAttribute(c, 3));
  return geo;
}

/** Only the attributes the shader reads, non-indexed, so differently built parts merge. */
function plain(geo: BufferGeometry, keep: readonly string[]): BufferGeometry {
  const flat = geo.index ? geo.toNonIndexed() : geo;
  for (const name of Object.keys(flat.attributes)) if (!keep.includes(name)) flat.deleteAttribute(name);
  return flat;
}

/** Ring of stones and crossed logs: one lit mesh with vertex colours. */
function buildBase(config: BonfireConfig): BufferGeometry {
  const stoneColor = new Color(config.stones.color);
  const logColor = new Color(config.logs.color);
  const parts: BufferGeometry[] = [];
  const m = new Matrix4();
  const q = new Quaternion();
  const stones = ringPlacements(config.stones.count, config.stones.ringRadius, 0.3, 11);
  for (const s of stones) {
    const size = 0.17 + s.r * 0.12;
    const g = new IcosahedronGeometry(1, 0);
    q.setFromAxisAngle(new Vector3(0, 1, 0), s.r * 6.28);
    m.compose(new Vector3(s.x, size * 0.55, s.z), q, new Vector3(size * 1.5, size, size * 1.2));
    g.applyMatrix4(m);
    parts.push(plain(paint(g, stoneColor, 0.75 + s.r * 0.4), ['position', 'normal', 'color']));
  }
  const logs = ringPlacements(config.logs.count, 0, 0, 23);
  for (let i = 0; i < logs.length; i++) {
    const yaw = (i / logs.length) * Math.PI + hash2i(i, 31) * 0.3;
    const g = new CylinderGeometry(0.08, 0.1, config.logs.length, 6);
    g.rotateZ(Math.PI / 2 - 0.45);
    g.rotateY(yaw);
    g.translate(0, 0.28, 0);
    parts.push(plain(paint(g, logColor, 0.8 + hash2i(i, 5) * 0.4), ['position', 'normal', 'color']));
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/** Flame cones and the ground glow disc, with per-vertex height (aT), flame seed, heat and kind (0 cone, 1 disc). */
function buildFlames(config: BonfireConfig): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const tag = (geo: BufferGeometry, t: Float32Array, seed: number, heat: number, kind: number): BufferGeometry => {
    const n = geo.getAttribute('position').count;
    geo.setAttribute('aT', new Float32BufferAttribute(t, 1));
    geo.setAttribute('aSeed', new Float32BufferAttribute(new Float32Array(n).fill(seed), 1));
    geo.setAttribute('aHeat', new Float32BufferAttribute(new Float32Array(n).fill(heat), 1));
    geo.setAttribute('aKind', new Float32BufferAttribute(new Float32Array(n).fill(kind), 1));
    return plain(geo, ['position', 'aT', 'aSeed', 'aHeat', 'aKind']);
  };
  config.flames.layers.forEach((layer, li) => {
    for (const [ti, p] of tonguePlacements(layer, li + 40).entries()) {
      const tall = 0.8 + p.r * 0.4;
      const cone = new ConeGeometry(layer.radius, layer.height * tall, 8, 5, true);
      cone.translate(0, (layer.height * tall) / 2 + 0.2, 0);
      const pos = cone.getAttribute('position');
      const t = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) t[i] = Math.min(1, Math.max(0, (pos.getY(i) - 0.2) / (layer.height * tall)));
      cone.translate(p.x, 0, p.z);
      parts.push(tag(cone, t, hash2i(li * 9 + ti, 3), layer.heat, 0));
    }
  });
  const disc = new CircleGeometry(config.glow.radius, 24);
  disc.rotateX(-Math.PI / 2);
  disc.translate(0, 0.06, 0);
  const dp = disc.getAttribute('position');
  const dt = new Float32Array(dp.count);
  for (let i = 0; i < dp.count; i++) dt[i] = Math.min(1, Math.hypot(dp.getX(i), dp.getZ(i)) / config.glow.radius);
  parts.push(tag(disc, dt, 0.5, 0.3, 1));
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/** Small octahedra, each tagged with its own seed; the shader moves every ember along its own rising path. */
function buildEmbers(config: BonfireConfig, count: number): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const g = new OctahedronGeometry(config.embers.size, 0);
    const n = g.getAttribute('position').count;
    g.setAttribute('aSeed', new Float32BufferAttribute(new Float32Array(n).fill((i + 0.5) / count), 1));
    parts.push(plain(g, ['position', 'aSeed']));
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

function rgb(hex: string): Node<'vec3'> {
  const c = new Color(hex);
  return vec3(c.r, c.g, c.b);
}

function flameMaterial(config: BonfireConfig): MeshBasicNodeMaterial {
  const f = config.flames;
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  });
  const t = attribute('aT', 'float') as FloatNode;
  const seed = attribute('aSeed', 'float') as FloatNode;
  const heat = attribute('aHeat', 'float') as FloatNode;
  const kind = attribute('aKind', 'float') as FloatNode;
  const phase = time.mul(f.wobbleSpeed).add(seed.mul(40));
  const sway = float(f.wobble).mul(pow(t, 1.5)).mul(float(1).sub(kind));
  const lick = float(1).add(
    sin(time.mul(f.flickerSpeed).add(seed.mul(17)))
      .mul(0.12)
      .mul(float(1).sub(kind)),
  );
  const p = positionLocal;
  material.positionNode = vec3(
    p.x.mul(float(1).sub(t.mul(0.55).mul(float(1).sub(kind)))).add(sin(phase.add(t.mul(4))).mul(sway)),
    p.y.mul(lick),
    p.z.mul(float(1).sub(t.mul(0.55).mul(float(1).sub(kind)))).add(cos(phase.mul(0.8).add(t.mul(3))).mul(sway)),
  );
  const flicker = float(1).sub(
    sin(time.mul(f.flickerSpeed).add(seed.mul(31)))
      .mul(0.5)
      .add(0.5)
      .mul(f.flickerStrength),
  );
  const body = mix(rgb(f.deep), rgb(f.hot), smoothstep(0.1, 0.9, heat.add(float(1).sub(t).mul(0.35))));
  const flameColor = body.mul(flicker).mul(1.05);
  const glowColor = rgb(config.glow.color).mul(config.glow.strength).mul(flicker);
  material.colorNode = select(kind.greaterThan(0.5), glowColor.mul(pow(float(1).sub(t), 2)), flameColor);
  material.opacityNode = select(kind.greaterThan(0.5), float(1), pow(float(1).sub(t), 0.9).mul(0.7));
  return material;
}

function emberMaterial(config: BonfireConfig): MeshBasicNodeMaterial {
  const e = config.embers;
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  const seed = attribute('aSeed', 'float') as FloatNode;
  const speed = float(e.speed[0]).add(seed.mul(float(e.speed[1] - e.speed[0])));
  const life = time.mul(speed).add(seed.mul(7.31)).fract();
  const angle = seed.mul(61.7);
  const sway = sin(time.mul(1.7).add(seed.mul(23)))
    .mul(e.drift)
    .mul(life);
  const radius = float(0.25).add(life.mul(e.drift)).mul(seed.mul(13.1).fract());
  const shrink = float(1).sub(life.mul(life));
  material.positionNode = vec3(
    positionLocal.x.mul(shrink).add(cos(angle).mul(radius)).add(sway),
    positionLocal.y.mul(shrink).add(float(0.6).add(life.mul(e.rise))),
    positionLocal.z.mul(shrink).add(sin(angle).mul(radius)).sub(sway.mul(0.5)),
  );
  material.colorNode = rgb(e.color).mul(float(1.6).sub(life));
  material.opacityNode = float(1).sub(life);
  return material;
}

/**
 * The Newroz bonfire: three draw calls (lit stones and logs, animated flame cones with a ground glow, rising embers).
 * Flames flicker and wobble in the shader from the global time; nothing here collides, burns or hurts.
 */
export class Bonfire {
  readonly root = new Group();

  constructor(tier: TierId, config: BonfireConfig = BONFIRE) {
    this.root.name = 'newroz_bonfire';
    const base = new Mesh(
      buildBase(config),
      new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }),
    );
    base.name = 'bonfire_base';
    const flames = new Mesh(buildFlames(config), flameMaterial(config));
    flames.name = 'bonfire_flames';
    flames.frustumCulled = false;
    flames.renderOrder = 2;
    this.root.add(base, flames);
    const embers = emberCount(config, tier);
    if (embers > 0) {
      const sparks = new Mesh(buildEmbers(config, embers), emberMaterial(config));
      sparks.name = 'bonfire_embers';
      sparks.frustumCulled = false;
      sparks.renderOrder = 3;
      this.root.add(sparks);
    }
  }

  place(x: number, y: number, z: number): void {
    this.root.position.set(x, y, z);
  }

  dispose(): void {
    this.root.removeFromParent();
    disposeObject(this.root, { materials: true });
  }
}
