import { describe, expect, it } from 'vitest';
import { FLORA_CHUNKS } from './blocks';
import { FloraField, type Chunk, type FloraView } from './floraField';
import { faceDirection } from './quadtree';
import { cross, normalize, type Vec3 } from './math';
import { FLORA_KINDS, buildFloraMeshes } from '../world/floraMeshes';
import { SYSTEM_COUNT } from '../world/galaxyMap';
import { generateSystem } from '../world/system';
import { terrainHeight, terrainParams } from '../world/terrain';

const PLANETS = Array.from({ length: SYSTEM_COUNT }, (_, seed) => generateSystem(seed)).flatMap(
  (system) => system.planets.filter((p) => !p.giant && p.biomes.some((b) => b.spec.flora.length)),
);
type Planet = (typeof PLANETS)[number];
const MESHES = buildFloraMeshes();
const HIGH = { tiles: 1024, reach: 1, grass: 80 };
const LOW = { tiles: 784, reach: 0.85, grass: 56 };
const BUDGET = { high: 48, low: 24 };

const field = (options = HIGH) =>
  new FloraField({
    ...options,
    heightOf: (kind) => (kind < 0 ? 1 : MESHES.get(FLORA_KINDS[kind])!.height),
  });
/** From `eye` along `forward`, with a wide lens. */
function look(eye: Vec3, forward: Vec3): FloraView {
  const f = normalize(forward);
  const right = normalize(cross(f, Math.abs(f[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  return {
    eye,
    basis: { right, up: cross(right, f), forward: f },
    tanHalf: 0.6,
    aspect: 1.8,
    height: 1080,
    shadow: 212,
    farShadow: true,
  };
}
const down = (eye: Vec3) => look(eye, eye.map((x) => -x) as Vec3);

/** A point `height` metres above the ground in the direction `n`. */
function above(planet: Planet, n: Vec3, height: number): Vec3 {
  const l = Math.hypot(...n);
  const d = n.map((x) => x / l) as Vec3;
  const ground = Math.max(terrainHeight(terrainParams(planet), d[0], d[1], d[2], 8), 0);
  return d.map((x) => x * (1 + ground + height / planet.meters)) as Vec3;
}

function settle(plants: FloraField, planet: Planet, eye: Vec3, budget: number) {
  let frames = 0;
  while (plants.update(planet, eye, frames * 16, budget).length && frames < 200) frames++;
  return frames;
}

describe('plants around the camera', () => {
  it('are all there within half a second', () => {
    for (const planet of PLANETS.slice(0, 12)) {
      expect(settle(field(), planet, above(planet, [0.3, 0.4, 0.8], 20), 48)).toBeLessThan(30);
      expect(settle(field(LOW), planet, above(planet, [0.3, 0.4, 0.8], 20), 24)).toBeLessThan(30);
    }
  });

  it('never come late in a fast flight', () => {
    for (const [options, budget] of [
      [HIGH, BUDGET.high],
      [LOW, BUDGET.low],
    ] as const) {
      let placed = 0;
      for (const planet of PLANETS.slice(0, 4)) {
        const plants = field(options);
        const at = (meters: number) =>
          above(
            planet,
            [Math.sin(meters / planet.meters), 0.35, Math.cos(meters / planet.meters)],
            20,
          );
        settle(plants, planet, at(0), budget);
        const late: Chunk[] = [];
        // 240 m/s at thirty frames a second: boost, well above the ground.
        for (let frame = 1; frame < 150; frame++) {
          const jobs = plants.update(planet, at(frame * 8), 1e4 + frame * 33, budget);
          placed += jobs.length;
          late.push(...jobs.filter((c) => c.born > 0));
        }
        expect(late.length, planet.name).toBe(0);
      }
      expect(placed).toBeGreaterThan(100);
    }
  });

  it('stay where they are while the camera moves', () => {
    const planet = PLANETS[0];
    const plants = field();
    settle(plants, planet, above(planet, [0.3, 0.4, 0.8], 20), 48);
    const before = new Map(
      plants.species.flatMap((s) => s.chunks.map((c) => [c.key, c.tile] as const)),
    );
    const step = 60 / planet.meters;
    settle(plants, planet, above(planet, [0.3 + step, 0.4, 0.8], 20), 48);
    let kept = 0;
    for (const s of plants.species)
      for (const c of s.chunks) {
        if (!before.has(c.key)) continue;
        expect(c.tile).toBe(before.get(c.key));
        kept++;
      }
    expect(kept).toBeGreaterThan(before.size * 0.6);
  });

  it('never share a tile, and fit into a draw', () => {
    for (const [options, budget] of [
      [HIGH, 48],
      [LOW, 24],
    ] as const) {
      for (const planet of PLANETS.slice(0, 20)) {
        const plants = field(options);
        for (const n of [
          [0.3, 0.4, 0.8],
          [0.9, -0.2, 0.1],
        ] as Vec3[]) {
          const eye = above(planet, n, 200);
          settle(plants, planet, eye, budget);
          const tiles = plants.species.flatMap((s) =>
            s.chunks.filter((c) => c.tile >= 0).map((c) => c.tile),
          );
          expect(new Set(tiles).size).toBe(tiles.length);
          expect(Math.max(0, ...tiles)).toBeLessThan(options.tiles);
          for (const s of plants.species) {
            const { chunks } = plants.select(s, down(eye));
            expect(chunks.length, `${planet.name} ${FLORA_KINDS[s.kind]}`).toBeLessThan(
              FLORA_CHUNKS,
            );
          }
        }
      }
    }
  });

  it('carry on across the edge of a cube face', () => {
    const planet =
      PLANETS.find((p) => p.biomes.every((b) => b.spec.flora.length > 1)) ?? PLANETS[0];
    const plants = field();
    const eye = above(planet, faceDirection(0, 0.9999, 0.2), 20);
    settle(plants, planet, eye, 48);
    const wide = plants.species.find((s) => s.reach > 400)!;
    expect(new Set(wide.chunks.map((c) => c.face)).size).toBeGreaterThan(1);
  });

  it('are left out where they cannot grow, and high above the ground', () => {
    const planet = PLANETS[0];
    const plants = field();
    settle(plants, planet, above(planet, [0.3, 0.4, 0.8], 20), 48);
    const params = terrainParams(planet);
    expect(params.biomes.length).toBeGreaterThan(0);
    for (const s of plants.species)
      for (const c of s.chunks) expect(c.state === 'placed').toBe(c.tile >= 0);
    settle(plants, planet, above(planet, [0.3, 0.4, 0.8], 5000), 48);
    expect(plants.species.flatMap((s) => s.chunks)).toHaveLength(0);
    for (const s of plants.species)
      expect(plants.select(s, down(above(planet, [0.3, 0.4, 0.8], 5000))).chunks).toHaveLength(0);
  });

  it('are each drawn with one mesh, and only within view', () => {
    const planet = PLANETS[0];
    const plants = field();
    const eye = above(planet, [0.3, 0.4, 0.8], 20);
    settle(plants, planet, eye, 48);
    const ahead = look(eye, cross(eye, [0, 1, 0]));
    const behind = look(eye, cross([0, 1, 0], eye));
    let drawn = 0;
    for (const s of plants.species) {
      const seen = new Set<string>();
      let split = 0;
      for (const view of [ahead, behind]) {
        const { chunks, near, far } = plants.select(s, view);
        for (const list of [near, far])
          for (const spot of list.data.subarray(0, list.count)) {
            const c = chunks[Math.floor(spot / 256)];
            expect(c.spots).toContain(spot % 256);
            // The two directions share what stands right at the camera.
            const key = `${view === ahead} ${c.key} ${spot % 256}`;
            expect(seen.has(key)).toBe(false);
            seen.add(key);
          }
        split += near.count + far.count;
      }
      const all = s.chunks.reduce((n, c) => n + c.spots.length, 0);
      expect(split).toBeLessThan(Math.max(all, 40));
      drawn += split;
    }
    expect(drawn).toBeGreaterThan(200);
  });
});
