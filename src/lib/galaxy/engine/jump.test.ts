import { describe, expect, it } from 'vitest';
import { orbitPose, planDetour, poseBasis } from './camera';
import { jumpPath } from './jump';
import { add, dot, length, sub, type Vec3 } from './math';

const STARS: [Vec3, Vec3][] = [
  [
    [0, 0, 0],
    [9, 0.3, -4],
  ],
  // Behind the starting camera, and close by.
  [
    [2, 0, 1],
    [2.4, 0.05, 1.3],
  ],
  [
    [-7, -0.2, 3],
    [6, 0.2, -8],
  ],
];

describe('jumps between stars', () => {
  for (const [i, [a, b]] of STARS.entries()) {
    const from = orbitPose(a, 0.4 + i, 0.5, 0.01, 0.1, 42);
    const to = orbitPose(b, 2.5 - i, 0.4, 0.012, 0, 42);
    const path = jumpPath(from, to, a, b);

    it(`${i + 1}: leaves and arrives exactly where the orbit views are`, () => {
      expect(path.pose(0)).toEqual(from);
      expect(path.pose(1)).toEqual(to);
      expect(length(sub(path.pose(1e-6).eye, from.eye))).toBeLessThan(1e-4);
      expect(length(sub(path.pose(1 - 1e-6).eye, to.eye))).toBeLessThan(1e-4);
      expect(path.middle).toBeGreaterThan(0.3);
      expect(path.middle).toBeLessThan(0.7);
    });

    it(`${i + 1}: turns without a snap and never dives into a star`, () => {
      const steps = 600;
      let previous = poseBasis(path.pose(0));
      for (let s = 1; s <= steps; s++) {
        const pose = path.pose(s / steps);
        const basis = poseBasis(pose);
        for (const key of ['forward', 'up'] as const) {
          expect(Math.acos(Math.min(1, dot(previous[key], basis[key])))).toBeLessThan(0.05);
        }
        previous = basis;
        for (const star of [a, b]) expect(length(sub(pose.eye, star))).toBeGreaterThan(0.007);
      }
    });
  }

  it('go round the planet the camera circled', () => {
    const a: Vec3 = [0, 0, 0];
    const b: Vec3 = [9, 0, 0];
    // Between the star and the planet, which hides the way out.
    const planet = { position: add(a, [0.004, 0, 0]), radius: 0.0001 };
    const from = orbitPose(planet.position, -Math.PI / 2, 0, 0.00048, 0, 42);
    const path = jumpPath(from, orbitPose(b, 2, 0.4, 0.012, 0, 42), a, b);
    const eye = (t: number) => path.pose(t * path.middle).eye;
    const detour = planDetour(
      Array.from({ length: 65 }, (_, i) => ({ eye: eye(i / 64), bodies: [planet] })),
    );
    const nearest = (at: (t: number) => Vec3) =>
      Math.min(
        ...Array.from({ length: 2001 }, (_, i) => length(sub(at(i / 2000), planet.position))),
      ) / planet.radius;
    expect(nearest(eye)).toBeLessThan(0.5);
    expect(nearest((t) => add(eye(t), detour(t)))).toBeGreaterThan(1.2);
    expect(detour(0)).toEqual([0, 0, 0]);
  });

  it('look at the destination on the way', () => {
    const [a, b] = STARS[0];
    const path = jumpPath(
      orbitPose(a, 1, 0.5, 0.01, 0, 42),
      orbitPose(b, 2, 0.4, 0.01, 0, 42),
      a,
      b,
    );
    const pose = path.pose(0.52);
    const aim = sub(b, pose.eye);
    expect(dot(pose.forward, aim) / length(aim)).toBeGreaterThan(0.99);
  });
});
