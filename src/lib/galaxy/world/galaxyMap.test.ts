import { describe, expect, it } from 'vitest';
import { CENSUS, GALAXY_SITES, SYSTEM_COUNT, systemAt } from './galaxyMap';
import type { NebulaKind } from './nebula';
import type { StarType } from './system';

const SYSTEMS = GALAXY_SITES.map((site) => ({ site, system: systemAt(site) }));

describe('the galaxy', () => {
  it('holds as many stars of each type as the census says', () => {
    const found: Partial<Record<StarType, number>> = {};
    for (const { type } of GALAXY_SITES) found[type] = (found[type] ?? 0) + 1;
    expect(found).toEqual(CENSUS);
    expect(GALAXY_SITES).toHaveLength(SYSTEM_COUNT);
  });

  it('has a black hole at its heart', () => {
    const [heart] = GALAXY_SITES;
    expect(heart.type).toBe('blackhole');
    expect(heart.position).toEqual([0, 0, 0]);
  });

  it('keeps short-lived stars in the arms they were born in', () => {
    const young = GALAXY_SITES.filter(({ type }) => type === 'O' || type === 'B');
    expect(young.map(({ region }) => region)).toEqual(young.map(() => 'arm'));
  });

  it('lights nebulae only where something can', () => {
    const lit: Record<NebulaKind, StarType[]> = {
      emission: ['O', 'B'],
      reflection: ['B', 'A'],
      planetary: ['dwarf'],
      remnant: ['pulsar'],
    };
    const clouds = SYSTEMS.filter(({ system }) => system.nebula);
    // A sight to find, not the backdrop of every star.
    expect(clouds.length).toBeGreaterThan(5);
    expect(clouds.length).toBeLessThan(SYSTEM_COUNT / 8);
    for (const { site, system } of clouds) expect(lit[system.nebula!.kind]).toContain(site.type);
  });

  it('gives every system a name of its own', () => {
    expect(new Set(SYSTEMS.map(({ system }) => system.name)).size).toBe(SYSTEM_COUNT);
  });
});
