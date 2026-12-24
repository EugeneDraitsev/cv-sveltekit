import { describe, expect, it } from 'vitest';
import { generateSystem } from '../world/system';
import { add, dot, length, normalize, scale, sub, type Vec3 } from './math';
import { PlanetRig, chooseLandingSite, emptyInput } from './planetRig';

const FRAME = 1 / 60;
const WORLDS = Array.from({ length: 12 }, (_, seed) => generateSystem(seed * 5))
  .flatMap((system) => system.planets.filter((p) => !p.giant).slice(0, 1))
  .slice(0, 8);

function land(planet: (typeof WORLDS)[number], height: number) {
  const rig = new PlanetRig(planet);
  const sun = normalize([0.4, 0.3, 0.86]);
  const { site, heading } = chooseLandingSite(planet, sun, sun);
  const eye = scale(site, 1 + rig.ground(site) + height / planet.meters);
  rig.adopt({ eye, forward: heading, up: site, fov: 62 });
  return rig;
}

/** Metres of the shown eye above the ground right below it. */
function clearance(rig: PlanetRig) {
  const { eye } = rig.pose();
  const r = length(eye);
  return (r - 1 - rig.ground(scale(eye, 1 / r))) * rig.meters;
}

describe('exploring a planet', () => {
  it('walks at eye height, uphill and down, without jolts', () => {
    for (const planet of WORLDS) {
      const rig = land(planet, 2);
      rig.walking = true;
      const input = { ...emptyInput(), forward: 1 };
      for (let i = 0; i < 90; i++) rig.update(emptyInput(), FRAME);
      let last = rig.pose().eye;
      let lastRise = 0;
      for (let i = 0; i < 600; i++) {
        rig.update(input, FRAME);
        const { eye } = rig.pose();
        expect(clearance(rig)).toBeGreaterThan(0.5);
        expect(clearance(rig)).toBeLessThan(6);
        const rise = dot(sub(eye, last), rig.up) * rig.meters;
        // Metres per frame, frame to frame.
        expect(Math.abs(rise - lastRise)).toBeLessThan(0.12);
        last = eye;
        lastRise = rise;
      }
    }
  });

  it('flies low over the terrain without ever going into it', () => {
    for (const planet of WORLDS) {
      const rig = land(planet, 38);
      const input = { ...emptyInput(), forward: 1, boost: true };
      let last: Vec3 = rig.pose().forward;
      for (let i = 0; i < 600; i++) {
        rig.update(input, FRAME);
        const { eye, forward } = rig.pose();
        expect(clearance(rig)).toBeGreaterThan(0.6);
        expect(eye.every(Number.isFinite)).toBe(true);
        expect(dot(last, forward)).toBeGreaterThan(0.9995);
        last = forward;
      }
    }
  });

  it('keeps the horizon level through a full look round', () => {
    const rig = land(WORLDS[0], 38);
    const input = { ...emptyInput(), lookX: 12 };
    for (let i = 0; i < 400; i++) rig.update(input, FRAME);
    for (let i = 0; i < 200; i++) rig.update(emptyInput(), FRAME);
    const { forward, up } = rig.pose();
    const level = normalize(add(rig.up, scale(forward, -dot(rig.up, forward))));
    expect(dot(level, up)).toBeGreaterThan(0.9999);
  });
});
