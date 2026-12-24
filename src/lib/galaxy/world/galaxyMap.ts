import { mulberry32, pickWeighted } from './rng';
import { getSystem, systemName, type StarType } from './system';
import { rotateY, type Vec3 } from '../engine/math';

/**
 * The explorable systems: a deterministic, stratified scatter over the
 * procedural galaxy. Each entry seeds a whole star system (see system.ts);
 * the GPU star field around them is decorative.
 */
export interface GalaxySystemSite {
  index: number;
  /** Position in the un-rotated galaxy frame. */
  position: Vec3;
  /** Seed for the system generator. */
  seed: number;
  type: StarType;
  /** Where in the galaxy it lies. */
  region: Region;
}

export type Region = 'core' | 'arm' | 'disk' | 'halo';

export const SYSTEM_COUNT = 160;

/**
 * How many of each there are. The order of magnitude is that of the real
 * Milky Way: small red stars are by far the most common, hot blue ones and
 * the remnants of dead ones rare. Rare types are still a little more common
 * than they should be, or among this few there would be none.
 */
export const CENSUS: Record<StarType, number> = {
  M: 66,
  K: 31,
  G: 20,
  F: 12,
  A: 7,
  B: 5,
  O: 2,
  giant: 6,
  dwarf: 6,
  pulsar: 3,
  blackhole: 2,
};

/**
 * Where each type is found, as relative weights. Stars are born in the arms,
 * and the heavy ones do not live long enough to leave them; the core and the
 * halo are old and have only small or burnt-out stars left.
 */
const HOME: Record<StarType, Record<Region, number>> = {
  M: { core: 3, arm: 1, disk: 1.5, halo: 4 },
  K: { core: 3, arm: 1, disk: 1.5, halo: 3 },
  G: { core: 1, arm: 1, disk: 1.5, halo: 0.4 },
  F: { core: 0.2, arm: 1.5, disk: 1, halo: 0.05 },
  A: { core: 0, arm: 4, disk: 0.4, halo: 0 },
  B: { core: 0, arm: 20, disk: 0, halo: 0 },
  O: { core: 0, arm: 40, disk: 0, halo: 0 },
  giant: { core: 5, arm: 0.5, disk: 1, halo: 2 },
  dwarf: { core: 1, arm: 0.7, disk: 1.5, halo: 1.5 },
  pulsar: { core: 0.3, arm: 3, disk: 1, halo: 0.2 },
  blackhole: { core: 0, arm: 1, disk: 1.5, halo: 0.5 },
};

/** Rarest first, so they get their pick of the places that suit them. */
const RARITY = (Object.keys(CENSUS) as StarType[]).toSorted((a, b) => CENSUS[a] - CENSUS[b]);

export const GALAXY_SITES: GalaxySystemSite[] = (() => {
  const random = mulberry32(92741);
  const places = Array.from({ length: SYSTEM_COUNT }, (_, index) => {
    // The first one is the galaxy's own heart.
    if (index === 0) return { index, position: [0, 0, 0] as Vec3, region: 'core' as Region };
    const r = 2.2 + 10.7 * Math.sqrt((index + 0.5) / SYSTEM_COUNT);
    const roll = random();
    const region: Region = r < 3.6 ? 'core' : roll < 0.6 ? 'arm' : roll < 0.94 ? 'disk' : 'halo';
    const arm = (index % 4) * Math.PI * 0.5;
    const spread = region === 'arm' ? 0.24 : region === 'disk' ? 1.3 : 2;
    const a = 3.5 * Math.log(1 + r / 1.4) + arm + (random() - 0.5) * spread;
    const warp = Math.sin(a * 2 + r * 0.3) * Math.max(0, (r - 7) / 7) * 0.38;
    const y =
      region === 'halo'
        ? (random() < 0.5 ? -1 : 1) * (1 + random() * 1.4)
        : (random() - 0.5) * (region === 'arm' ? 0.24 : 0.6) + warp;
    return { index, position: [Math.cos(a) * r, y, Math.sin(a) * r] as Vec3, region };
  });
  const types: StarType[] = Array.from({ length: SYSTEM_COUNT }, () => 'M');
  types[0] = 'blackhole';
  const free = new Set(places.slice(1).map((place) => place.index));
  for (const type of RARITY) {
    for (let n = type === 'blackhole' ? 1 : 0; n < CENSUS[type] && free.size; n++) {
      const index = pickWeighted(
        random,
        [...free].map((i) => [i, HOME[type][places[i].region] + 1e-6] as const),
      );
      types[index] = type;
      free.delete(index);
    }
  }
  const names = new Set<string>();
  return places.map(({ index, position, region }) => {
    let seed = Math.floor(random() * 0x7fffffff);
    // Two systems of one name could not be told apart on the map.
    while (names.has(systemName(seed))) seed += 1;
    names.add(systemName(seed));
    return { index, position, region, type: types[index], seed };
  });
})();

/** The star system at a site. */
export const systemAt = (site: GalaxySystemSite) => getSystem(site.seed, site.type);

/** World position of a site for the current galaxy rotation and thickness. */
export function siteWorld(site: GalaxySystemSite, angle: number, thickness = 1): Vec3 {
  const p = site.position;
  return rotateY([p[0], p[1] * thickness, p[2]], angle);
}
