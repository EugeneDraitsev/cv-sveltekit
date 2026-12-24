import { describe, expect, it } from 'vitest';
import {
  OrbitRig,
  centreDisk,
  flightPose,
  orbitPose,
  planDetour,
  poseBasis,
  stayOutside,
  type Body,
  type Pose,
} from './camera';
import { add, length, scale, sub, type Vec3 } from './math';
import { SystemState } from './systemState';
import { GALAXY_SITES, systemAt } from '../world/galaxyMap';

/** Vertical and horizontal middle of a disk's projected rim, in NDC. */
function rimMiddle(pose: Pose, radius: number, aspect: number) {
  const b = poseBasis(pose);
  const tanHalf = Math.tan((pose.fov * Math.PI) / 360);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < 360; i++) {
    const a = (i / 360) * Math.PI * 2;
    const p: Vec3 = [Math.cos(a) * radius, 0, Math.sin(a) * radius];
    const rel = [0, 1, 2].map((k) => p[k] - pose.eye[k]);
    const dot = (v: Vec3) => rel[0] * v[0] + rel[1] * v[1] + rel[2] * v[2];
    const z = dot(b.forward);
    x0 = Math.min(x0, dot(b.right) / (z * tanHalf * aspect));
    x1 = Math.max(x1, dot(b.right) / (z * tanHalf * aspect));
    y0 = Math.min(y0, dot(b.up) / (z * tanHalf));
    y1 = Math.max(y1, dot(b.up) / (z * tanHalf));
  }
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

describe('centreDisk', () => {
  // The galaxy's opening view.
  const view = orbitPose([0, 0, 0], 0.55, 0.5, 34, 0.2, 38);

  it('starts off centre: perspective pulls the tilted disk low', () => {
    expect(rimMiddle(view, 13, 1.5).y).toBeLessThan(-0.1);
  });

  it('centres the projected rim and keeps the view direction', () => {
    const centred = centreDisk(view, [0, 0, 0], 13, 1.5);
    const middle = rimMiddle(centred, 13, 1.5);
    expect(Math.abs(middle.x)).toBeLessThan(0.01);
    expect(Math.abs(middle.y)).toBeLessThan(0.01);
    expect(centred.forward).toEqual(view.forward);
    expect(centred.up).toEqual(view.up);
  });

  it('applies the weights once, per axis', () => {
    const full = centreDisk(view, [0, 0, 0], 13, 1.5);
    const part = centreDisk(view, [0, 0, 0], 13, 1.5, 1, 0.6);
    const b = poseBasis(view);
    const up = (pose: Pose) =>
      [0, 1, 2].reduce((s, k) => s + (pose.eye[k] - view.eye[k]) * b.up[k], 0);
    expect(up(part) / up(full)).toBeCloseTo(0.6, 5);
  });

  it('leaves the rig alone once the camera is in among the stars', () => {
    const rig = new OrbitRig();
    rig.disk = { radius: 13, aspect: 1.5 };
    rig.set({ yaw: 0.55, pitch: 0.5, roll: 0.2, fov: 38, distance: 14 }, true);
    expect(rig.pose()).toEqual(orbitPose([0, 0, 0], 0.55, 0.5, 14, 0.2, 38));
  });
});

describe('OrbitRig', () => {
  it('turns back the short way after any number of turns', () => {
    const rig = new OrbitRig();
    rig.set({ yaw: 0.5 }, true);
    for (let i = 0; i < 40; i++) rig.drag(100, 0);
    rig.update(0);
    const wound = rig.yaw;
    rig.set({ yaw: 0.5 });
    expect(Math.abs(rig.want.yaw - wound)).toBeLessThanOrEqual(Math.PI + 1e-9);
  });

  it('holds a followed planet still, however fast it goes', () => {
    const rig = new OrbitRig();
    let at: Vec3 = [10, 0, 0];
    rig.set({ target: at, distance: 3 }, true);
    rig.follow = () => at;
    const before = sub(rig.pose().eye, at);
    for (let i = 1; i <= 120; i++) {
      at = [10 * Math.cos(i * 0.05), 0, 10 * Math.sin(i * 0.05)];
      rig.update(1 / 60);
      expect(length(sub(sub(rig.pose().eye, at), before))).toBeLessThan(1e-9);
    }
  });
});

describe('flight paths', () => {
  const STEPS = 60;
  const from: Vec3 = [-10, 0, 0];
  const straight = (t: number): Vec3 => add(from, [20 * t, 0, 0]);
  const plan = (bodies: Body[]) =>
    planDetour(Array.from({ length: STEPS + 1 }, (_, i) => ({ eye: straight(i / STEPS), bodies })));

  it('go round whatever is in the way, in one smooth curve', () => {
    for (const offset of [0, 0.02, 0.6, -0.9]) {
      const body = { position: [1, offset, 0] as Vec3, radius: 1 };
      const detour = plan([body]);
      let last = straight(0);
      let lastStep: Vec3 | null = null;
      for (let i = 1; i <= 400; i++) {
        const eye = add(straight(i / 400), detour(i / 400));
        expect(length(sub(eye, body.position))).toBeGreaterThan(1.9);
        const step = sub(eye, last);
        if (lastStep) expect(length(sub(step, lastStep))).toBeLessThan(0.01);
        lastStep = step;
        last = eye;
      }
    }
  });

  it('leave the orbit of a planet for the galaxy without crossing it', () => {
    // The camera is between the star and the planet, the galaxy beyond both.
    const state = new SystemState(systemAt(GALAXY_SITES[77]));
    state.update(0);
    const planet = state.planets[1];
    const out = Math.atan2(planet.position[0], planet.position[2]);
    const start = orbitPose(planet.position, out + Math.PI, 0, planet.radius * 4.8, 0, 40);
    const end = orbitPose([0, 0, 0], out, 0, state.system.extent * 400, 0, 38);
    const fly = (t: number, aside?: Vec3) =>
      flightPose(start, end, [0, 0, 0], [0, 0, 0], t, 0.42, [0, 0.7], aside).eye;
    const bodies = [planet, ...state.moons];
    const detour = planDetour(Array.from({ length: 65 }, (_, i) => ({ eye: fly(i / 64), bodies })));
    const nearest = (eye: (t: number) => Vec3) =>
      Math.min(
        ...Array.from({ length: 4001 }, (_, i) => length(sub(eye(i / 4000), planet.position))),
      ) / planet.radius;
    expect(nearest((t) => fly(t))).toBeLessThan(1);
    expect(nearest((t) => fly(t, detour(t)))).toBeGreaterThan(1.9);
  });

  it('go round a body that stands between two samples', () => {
    const body = { position: [1 / 6, 0.05, 0] as Vec3, radius: 0.05 };
    const detour = plan([body]);
    for (let i = 0; i <= 4000; i++) {
      const eye = add(straight(i / 4000), detour(i / 4000));
      expect(length(sub(eye, body.position))).toBeGreaterThan(0.05 * 1.9);
    }
  });

  it('start and end where they were meant to, and stay direct with room to spare', () => {
    const detour = plan([{ position: [0, 0.2, 0], radius: 1 }]);
    expect(length(detour(0))).toBeLessThan(1e-9);
    expect(length(detour(1))).toBeLessThan(1e-9);
    const clear = plan([{ position: [0, 8, 0], radius: 1 }]);
    for (let t = 0; t <= 1; t += 0.1) expect(length(clear(t))).toBe(0);
  });

  it('keep a free camera outside every body without a jump at the edge', () => {
    const body = { position: [0, 0, 0] as Vec3, radius: 2 };
    let last = Infinity;
    for (let d = 8; d > 0.01; d -= 0.01) {
      const out = length(stayOutside(scale([1, 0, 0], d), [body]));
      expect(out).toBeGreaterThanOrEqual(2 * 1.7);
      if (last < Infinity) expect(Math.abs(out - last)).toBeLessThan(0.02);
      last = out;
    }
  });
});
