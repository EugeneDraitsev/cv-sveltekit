import { describe, expect, it } from 'vitest';
import { SYSTEM_COUNT } from '../world/galaxyMap';
import { generateSystem } from '../world/system';
import { Weather } from './weather';
import type { Vec3 } from './math';

const PLANETS = Array.from({ length: SYSTEM_COUNT }, (_, seed) => generateSystem(seed)).flatMap(
  (system) => system.planets.filter((p) => !p.giant),
);
const near = (meters: number): Vec3 => [0, 1 + 20 / meters, 0];

function settle(weather: Weather, planet: (typeof PLANETS)[number], biome: number, seconds = 8) {
  for (let i = 0; i < seconds * 30; i++) weather.update(1 / 30, planet, biome, near(planet.meters));
}

describe('weather', () => {
  it('follows the biome underfoot, one kind at a time', () => {
    const planet = PLANETS.find(
      (p) =>
        p.atmosphere.density > 0.3 &&
        p.clouds > 0.3 &&
        new Set(p.biomes.flatMap((b) => b.spec.drift?.[0] ?? [])).size > 1,
    )!;
    const first = planet.biomes.findIndex((b) => b.spec.drift);
    const kind = planet.biomes[first].spec.drift![0];
    const second = planet.biomes.findIndex((b) => b.spec.drift && b.spec.drift[0] !== kind);
    const weather = new Weather();
    settle(weather, planet, first);
    expect(weather.kind).toBe(kind);
    expect(weather.amount).toBeCloseTo(planet.biomes[first].spec.drift![1], 1);
    // Crossing over, the old kind thins out before the new one starts.
    weather.update(1 / 30, planet, second, near(planet.meters));
    expect(weather.kind).toBe(kind);
    settle(weather, planet, second);
    expect(weather.kind).toBe(planet.biomes[second].spec.drift![0]);
  });

  it('needs air, and stays near the ground', () => {
    const airless = PLANETS.find((p) => p.atmosphere.density < 0.1)!;
    const weather = new Weather();
    for (let b = 0; b < airless.biomes.length; b++) {
      settle(weather, airless, b, 2);
      expect(weather.amount).toBe(0);
    }
    const windy = PLANETS.find((p) => p.atmosphere.density > 0.3 && p.biomes[0]?.spec.drift)!;
    const high: Vec3 = [0, 1 + 5000 / windy.meters, 0];
    for (let i = 0; i < 60; i++) weather.update(1 / 30, windy, 0, high);
    expect(weather.amount).toBe(0);
  });

  it('starts from clear air after leaving', () => {
    const planet = PLANETS.find((p) => p.atmosphere.density > 0.3 && p.biomes[0]?.spec.drift)!;
    const weather = new Weather();
    settle(weather, planet, 0);
    weather.reset();
    expect(weather.kind).toBeNull();
    expect(weather.amount).toBe(0);
  });
});
