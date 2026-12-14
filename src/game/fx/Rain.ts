import { BufferAttribute, BufferGeometry, Mesh, MeshBasicNodeMaterial, Vector3, type Object3D } from 'three/webgpu';
import { attribute, float, mod, select, uniform, vec3 } from 'three/tsl';
import type { WeatherConfig } from '../../content/weather';
import { WEATHER_UNIFORMS } from '../world/weatherUniforms';

/**
 * Falling rain: `drops.count` thin streaks (two crossed quads each, so they read from any side without
 * billboarding) in a box around the camera. The vertex shader drops them at `speed` and wraps them around the
 * camera, so nothing moves on the CPU: one draw call, two uniforms per frame.
 */
export class Rain {
  private readonly mesh: Mesh;
  private readonly time = uniform(0);
  private readonly camera = uniform(new Vector3());
  private clock = 0;

  constructor(root: Object3D, cfg: WeatherConfig['drops']) {
    const n = cfg.count;
    const seed = new Float32Array(n * 8 * 3);
    const corner = new Float32Array(n * 8 * 3);
    const index = new Uint32Array(n * 12);
    let s = 1;
    const rnd = (): number => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
    for (let d = 0; d < n; d++) {
      const sx = (rnd() * 2 - 1) * cfg.radius;
      const sy = rnd() * cfg.height;
      const sz = (rnd() * 2 - 1) * cfg.radius;
      for (let q = 0; q < 2; q++) {
        for (let c = 0; c < 4; c++) {
          const v = (d * 8 + q * 4 + c) * 3;
          seed.set([sx, sy, sz], v);
          corner.set([c === 0 || c === 3 ? -1 : 1, c >= 2 ? 1 : 0, q], v);
        }
        const b = d * 8 + q * 4;
        index.set([b, b + 1, b + 2, b, b + 2, b + 3], d * 12 + q * 6);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(n * 8 * 3), 3));
    g.setAttribute('seed', new BufferAttribute(seed, 3));
    g.setAttribute('corner', new BufferAttribute(corner, 3));
    g.setIndex(new BufferAttribute(index, 1));

    const sd = attribute('seed', 'vec3');
    const cr = attribute('corner', 'vec3');
    const cam = this.camera;
    const r = float(cfg.radius);
    const wrap = (v: typeof cam.x, c: typeof cam.x) => c.add(mod(v.sub(c).add(r), r.mul(2))).sub(r);
    const x = wrap(sd.x, cam.x);
    const z = wrap(sd.z, cam.z);
    const y = cam.y.sub(cfg.height / 2).add(mod(sd.y.sub(this.time.mul(cfg.speed)), cfg.height));
    const half = 0.006;
    const off = select(cr.z.lessThan(0.5), vec3(cr.x.mul(half), 0, 0), vec3(0, 0, cr.x.mul(half)));
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.name = 'rain';
    material.positionNode = vec3(x, y.add(cr.y.mul(cfg.length)), z).add(off);
    material.colorNode = vec3(0.78, 0.8, 0.84);
    material.opacityNode = WEATHER_UNIFORMS.rain.mul(cfg.opacity).mul(cr.y.mul(0.6).add(0.4));
    this.mesh = new Mesh(g, material);
    this.mesh.name = 'rain';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    root.add(this.mesh);
  }

  /** Follows the camera; drawn only while it rains and the tier allows it. */
  update(dt: number, camera: Vector3, rain: number, enabled: boolean): void {
    this.clock += dt;
    this.time.value = this.clock;
    this.camera.value.copy(camera);
    this.mesh.visible = enabled && rain > 0.02;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicNodeMaterial).dispose();
  }
}
