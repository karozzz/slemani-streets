import { describe, expect, it } from 'vitest';
import { ViewModelSchema, VIEW_MODEL } from '../../src/content/viewModel';
import { WeaponIdSchema } from '../../src/content/combat';
import { ViewModel, type ViewModelInput } from '../../src/game/player/viewModel';

const base: ViewModelInput = {
  weapon: 'rifle',
  aiming: false,
  speed: 0,
  yaw: 0,
  pitch: 0,
  landings: 0,
  landSpeed: 0,
  swap: 0,
};

function run(vm: ViewModel, seconds: number, fps: number, input: ViewModelInput): void {
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) vm.update(1 / fps, input);
}

describe('view model tuning', () => {
  it('validates and covers every weapon', () => {
    expect(() => ViewModelSchema.parse(VIEW_MODEL)).not.toThrow();
    for (const id of WeaponIdSchema.options) expect(VIEW_MODEL.weapons[id]).toBeDefined();
  });

  it('shows the right side of the gun at the hip and centres it when aiming', () => {
    for (const id of ['pistol', 'smg', 'shotgun', 'rifle'] as const) {
      const w = VIEW_MODEL.weapons[id];
      expect(w.hip.x).toBeGreaterThan(0.1);
      expect(w.hip.yaw).toBeGreaterThan(0.1);
      expect(Math.abs(w.aim.x)).toBeLessThan(0.02);
    }
  });
});

describe('ViewModel', () => {
  it("settles on each weapon's hip and aim placement", () => {
    for (const id of ['pistol', 'smg', 'shotgun', 'rifle'] as const) {
      const vm = new ViewModel();
      run(vm, 1, 60, { ...base, weapon: id });
      const hip = VIEW_MODEL.weapons[id].hip;
      expect(vm.pose.x).toBeCloseTo(hip.x, 4);
      expect(vm.pose.y).toBeCloseTo(hip.y, 4);
      expect(vm.pose.z).toBeCloseTo(hip.z, 4);
      expect(vm.pose.yaw).toBeCloseTo(hip.yaw, 4);
      run(vm, 1, 60, { ...base, weapon: id, aiming: true });
      const aim = VIEW_MODEL.weapons[id].aim;
      expect(vm.pose.x).toBeCloseTo(aim.x, 3);
      expect(vm.pose.y).toBeCloseTo(aim.y, 3);
      expect(vm.pose.z).toBeCloseTo(aim.z, 3);
    }
  });

  it('blends hip to aim smoothly in about 0.12 s', () => {
    const vm = new ViewModel();
    run(vm, 0.5, 60, base);
    vm.update(1 / 60, { ...base, aiming: true });
    expect(vm.aimBlend).toBeGreaterThan(0);
    expect(vm.aimBlend).toBeLessThan(0.5);
    run(vm, 0.12, 60, { ...base, aiming: true });
    expect(vm.aimBlend).toBeGreaterThan(0.9);
    expect(vm.aimBlend).toBeLessThan(1);
  });

  it('has no bob at rest and a growing bob with speed', () => {
    const swing = (speed: number, aiming = false): number => {
      const vm = new ViewModel();
      run(vm, 1.5, 120, { ...base, speed, aiming });
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < 240; i++) {
        vm.update(1 / 120, { ...base, speed, aiming });
        lo = Math.min(lo, vm.pose.x);
        hi = Math.max(hi, vm.pose.x);
      }
      return hi - lo;
    };
    expect(swing(0)).toBeLessThan(1e-9);
    const walk = swing(2);
    const sprint = swing(6);
    expect(walk).toBeGreaterThan(0);
    expect(sprint).toBeGreaterThan(walk);
    expect(swing(6, true)).toBeLessThan(sprint * 0.5);
  });

  it('bobs vertically at twice the lateral frequency', () => {
    const vm = new ViewModel();
    run(vm, 2, 240, { ...base, speed: 6 });
    const restX = VIEW_MODEL.weapons.rifle.hip.x;
    let xCross = 0;
    let yMinima = 0;
    let prevX = vm.pose.x - restX;
    let prevY = vm.pose.y;
    let prevDy = 0;
    for (let i = 0; i < 960; i++) {
      vm.update(1 / 240, { ...base, speed: 6 });
      const x = vm.pose.x - restX;
      if (prevX < 0 && x >= 0) xCross++;
      const dy = vm.pose.y - prevY;
      if (prevDy < 0 && dy >= 0) yMinima++;
      prevX = x;
      prevY = vm.pose.y;
      prevDy = dy;
    }
    expect(xCross).toBeGreaterThan(3);
    expect(yMinima).toBeGreaterThanOrEqual(2 * xCross - 1);
    expect(yMinima).toBeLessThanOrEqual(2 * xCross + 1);
  });

  it('sways against a turn and returns to rest', () => {
    const vm = new ViewModel();
    run(vm, 0.5, 60, base);
    const rest = vm.pose.yaw;
    let yaw = 0;
    for (let i = 0; i < 6; i++) {
      yaw += 0.05;
      vm.update(1 / 60, { ...base, yaw });
    }
    expect(vm.pose.yaw).toBeLessThan(rest);
    expect(rest - vm.pose.yaw).toBeLessThanOrEqual(VIEW_MODEL.sway.max + 1e-9);
    run(vm, 1, 60, { ...base, yaw });
    expect(vm.pose.yaw).toBeCloseTo(rest, 4);
  });

  it('ignores the yaw wrap-around when turning across +-pi', () => {
    const vm = new ViewModel();
    run(vm, 0.5, 60, { ...base, yaw: Math.PI - 0.01 });
    const rest = vm.pose.yaw;
    vm.update(1 / 60, { ...base, yaw: -Math.PI + 0.01 });
    expect(Math.abs(vm.pose.yaw - rest)).toBeLessThan(0.05);
  });

  it('dips on landing and recovers', () => {
    const vm = new ViewModel();
    run(vm, 0.5, 60, base);
    const rest = vm.pose.y;
    vm.update(1 / 60, { ...base, landings: 1, landSpeed: 6 });
    expect(vm.pose.y).toBeLessThan(rest - 0.01);
    run(vm, 1, 60, { ...base, landings: 1, landSpeed: 6 });
    expect(vm.pose.y).toBeCloseTo(rest, 4);
  });

  it('kicks back and pitches up, then recovers in about 0.15 s', () => {
    const vm = new ViewModel();
    run(vm, 0.5, 60, base);
    const z = vm.pose.z;
    const pitch = vm.pose.pitch;
    vm.kick(1);
    vm.update(0, base);
    expect(vm.pose.z).toBeGreaterThan(z);
    expect(vm.pose.pitch).toBeGreaterThan(pitch);
    run(vm, 0.15, 120, base);
    expect(vm.pose.z - z).toBeLessThan(VIEW_MODEL.recoil.back * 0.06);
    run(vm, 0.5, 60, base);
    expect(vm.pose.z).toBeCloseTo(z, 5);
    expect(vm.pose.pitch).toBeCloseTo(pitch, 5);
  });

  it('caps stacked kicks', () => {
    const vm = new ViewModel();
    for (let i = 0; i < 100; i++) vm.kick(5);
    vm.update(0, base);
    expect(vm.pose.z - VIEW_MODEL.weapons.rifle.hip.z).toBeLessThanOrEqual(
      VIEW_MODEL.recoil.max * VIEW_MODEL.recoil.back + 1e-9,
    );
  });

  it('converges to the same pose at 30 and 144 fps', () => {
    const a = new ViewModel();
    const b = new ViewModel();
    const input = { ...base, aiming: true, speed: 4 };
    run(a, 2, 30, input);
    run(b, 2, 144, input);
    expect(a.aimBlend).toBeCloseTo(b.aimBlend, 4);
    expect(a.pose.z).toBeCloseTo(b.pose.z, 4);
    expect(a.pose.yaw).toBeCloseTo(b.pose.yaw, 4);
    const c = new ViewModel();
    const d = new ViewModel();
    run(c, 2, 30, base);
    run(d, 2, 144, base);
    c.kick(1);
    d.kick(1);
    run(c, 0.3, 30, base);
    run(d, 0.3, 144, base);
    expect(c.pose.z).toBeCloseTo(d.pose.z, 4);
  });

  it('stays finite for dt = 0, NaN and huge steps', () => {
    const vm = new ViewModel();
    for (const dt of [0, Number.NaN, 5, -1]) {
      vm.update(dt, { ...base, speed: 5, aiming: true });
      for (const v of Object.values(vm.pose)) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('ViewModel weapon swap', () => {
  const settled = (swap: number, weapon: ViewModelInput['weapon'] = 'rifle'): ViewModel => {
    const vm = new ViewModel();
    run(vm, 1, 60, { ...base, weapon, swap });
    return vm;
  };

  it('has no offset at either end and the largest drop mid-swap', () => {
    const rest = settled(0);
    const down = settled(1);
    const mid = settled(0.5);
    expect(rest.pose.y).toBeCloseTo(VIEW_MODEL.weapons.rifle.hip.y, 4);
    expect(rest.pose.y - down.pose.y).toBeCloseTo(VIEW_MODEL.swap.drop, 4);
    expect(down.pose.y).toBeLessThan(mid.pose.y);
    expect(mid.pose.y).toBeLessThan(rest.pose.y);
    expect(down.pose.pitch).toBeLessThan(rest.pose.pitch);
  });

  it('follows a swap timeline down and back to the resting pose', () => {
    const vm = new ViewModel();
    run(vm, 1, 60, base);
    const restY = vm.pose.y;
    let lowest = restY;
    for (const level of [0, 0.25, 0.6, 1, 0.6, 0.25, 0]) {
      vm.update(1 / 60, { ...base, swap: level });
      lowest = Math.min(lowest, vm.pose.y);
    }
    expect(lowest).toBeLessThan(restY - VIEW_MODEL.swap.drop * 0.95);
    expect(vm.pose.y).toBeCloseTo(restY, 3);
  });

  it('treats -1, NaN and out-of-range levels as clamped', () => {
    const rest = settled(0);
    expect(settled(-1).pose.y).toBeCloseTo(rest.pose.y, 9);
    expect(settled(Number.NaN).pose.y).toBeCloseTo(rest.pose.y, 9);
    expect(settled(5).pose.y).toBeCloseTo(settled(1).pose.y, 9);
  });
});
