import type { FloraKind } from '../world/biomes';
import type { PlanetData } from '../world/system';
import { FLORA_KINDS, FLORA_SPACING } from '../world/floraMeshes';
import { gnoise, plantHash } from '../world/noise';
import { biomeAt, terrainHeight, terrainParams, type TerrainParams } from '../world/terrain';
import { FACES, faceDirection } from './quadtree';
import { FLORA_CHUNKS } from './blocks';
import type { Basis, Vec3 } from './math';

/** Cells along one side of a chunk, and texels along one side of its tile. */
export const TILE = 16;
/** The grass counts as a kind of its own. */
export const GRASS = -1;
const GRASS_SPACING = 0.85;

/**
 * How far each kind is drawn, in metres. Whatever stands out from a distance
 * goes as far as its spacing allows: about seventy plants in every direction.
 */
const REACH: Partial<Record<FloraKind, number>> = {
  flowers: 60,
  lavender: 56,
  reeds: 70,
  fern: 90,
  rocks: 110,
  glowPlant: 110,
  agave: 130,
  bush: 210,
  puffball: 230,
  coral: 260,
  baobab: 800,
  boneArch: 900,
  ruins: 1200,
  floatRock: 1500,
  monolith: 1800,
};
/**
 * The parts by which small plants are seen, in metres. They end where such a
 * part gets smaller than a pixel: beyond, it would only flicker.
 */
const DETAIL: Partial<Record<FloraKind, number>> = {
  flowers: 0.16,
  lavender: 0.14,
  reeds: 0.16,
  rocks: 0.45,
  glowPlant: 0.3,
  coral: 0.4,
  fern: 0.4,
  agave: 0.4,
};
const floraReach = (kind: FloraKind) => REACH[kind] ?? Math.min(640, FLORA_SPACING[kind] * 70);

/** Twins of `isTreeKind` and `isStone` in the shaders. */
const TREES = new Set([0, 1, 2, 3, 4, 5, 6, 14, 21, 23, 24, 26, 27, 28, 35]);
const STONES = new Set([12, 13, 17, 20, 22, 30, 31, 32, 34]);

/** Plants up to this tall leave no shadow worth drawing in the far cascade. */
const LOW_GROWTH = 3;
/** Heights from the eye at which a plant turns into its coarse mesh. */
const SPLIT = 18;
/** Metres between two looks at which biomes there are. */
const PROBE = 60;
/** Chunks wider than this are too few to be worth probing for biomes. */
const VAST = 500;
/** What appears within reach after all grows up over this many ms. */
const GROW = 700;
/** Below this density next to nothing grows. */
const TRACE = 0.004;
/** The largest plants are about this many times their mesh. */
const LARGEST = 1.7;

/** A square of 16×16 cells on a cube face, where one kind may grow. */
export interface Chunk {
  key: number;
  kind: number;
  face: number;
  u: number;
  v: number;
  /** Cells along a face edge at this kind's spacing. */
  cells: number;
  /** Direction of the middle; plants are placed relative to it. */
  origin: Vec3;
  /** Metres from the eye when the surroundings were last gathered. */
  distance: number;
  /** Its place in the atlas, or -1. */
  tile: number;
  /** `barren`: looked at, and nothing of this kind can grow there. */
  state: 'new' | 'barren' | 'placed';
  wanted: boolean;
  /** Bounding sphere of its plants (planet radii). */
  middle: Vec3;
  bound: number;
  /** The cells that may hold a plant, and where: relative to `origin`. */
  spots: Uint8Array;
  places: Float32Array;
  /** How far the ground may be from those places (radii). */
  slack: number;
  /** When it was placed, if that was within sight; else -Infinity. */
  born: number;
}

export interface Species {
  kind: number;
  /** Chunk size, reach and the distance of the coarse mesh, in metres. */
  size: number;
  reach: number;
  split: number;
  detail: number;
  spacing: number;
  height: number;
  /** Its density in every biome. */
  densities: number[];
  /** Every chunk within reach, nearest first. */
  chunks: Chunk[];
  /** The eye when they were gathered. */
  eye: Vec3 | null;
}

/** What the camera sees, in the body frame. */
export interface FloraView {
  eye: Vec3;
  basis: Basis;
  tanHalf: number;
  aspect: number;
  /** Height of the image in pixels. */
  height: number;
  /** Metres around the eye where plants cast near shadows; 0 for none. */
  shadow: number;
  /** Whether trees also cast into the far cascade. */
  farShadow: boolean;
}

/** A growing list of plants: 256 × index of the chunk + cell. */
export class SpotList {
  data = new Float32Array(1024);
  count = 0;
  push(spot: number) {
    if (this.count === this.data.length) {
      const larger = new Float32Array(this.count * 2);
      larger.set(this.data);
      this.data = larger;
    }
    this.data[this.count++] = spot;
  }
}

/**
 * The plants of one kind to draw this frame: the chunks they are in, and a
 * list each for the full and coarse mesh, both again for the near shadows,
 * and the coarse one for the far shadows. Reused from call to call.
 */
export interface Selection {
  chunks: Chunk[];
  /** How far this kind is drawn, in metres. */
  reach: number;
  near: SpotList;
  far: SpotList;
  nearShadow: SpotList;
  farShadow: SpotList;
  distantShadow: SpotList;
}

export interface FieldOptions {
  /** How many tiles the atlas holds. */
  tiles: number;
  /** Share of the full reach. */
  reach: number;
  /** Metres of grass around the eye; 0 for none. */
  grass: number;
  /** Mesh height of a kind in metres. */
  heightOf: (kind: number) => number;
}

const NO_SPOTS = new Uint8Array(0);
const NO_PLACES = new Float32Array(0);

/**
 * Which plants stand where around the camera. Every kind has its own grid of
 * chunks on the planet; a chunk is placed once, ahead of the camera, and stays
 * as it is until its tile is needed elsewhere. So nothing is laid out anew
 * while flying, and plants are ready before they come within sight.
 */
export class FloraField {
  species: Species[] = [];
  private planet: PlanetData | null = null;
  private params: TerrainParams | null = null;
  private chunks = new Map<number, Chunk>();
  /** Placed chunks that went out of reach, the longest gone first. */
  private idle = new Set<Chunk>();
  private free: number[] = [];
  /** Within reach but not looked at yet, the most urgent first. */
  private fresh: Chunk[] = [];
  /** Share of every biome at the points of a grid, by point. */
  private probes = new Map<number, Float32Array>();
  private selection: Selection = {
    chunks: [],
    reach: 0,
    near: new SpotList(),
    far: new SpotList(),
    nearShadow: new SpotList(),
    farShadow: new SpotList(),
    distantShadow: new SpotList(),
  };

  constructor(private readonly options: FieldOptions) {}

  private reset(planet: PlanetData) {
    this.planet = planet;
    this.params = planet.giant || !planet.biomes.length ? null : terrainParams(planet);
    this.chunks.clear();
    this.idle.clear();
    this.probes.clear();
    this.fresh = [];
    this.free = Array.from({ length: this.options.tiles }, (_, i) => this.options.tiles - 1 - i);
    const kinds = new Map<number, number[]>();
    planet.biomes.forEach(({ spec }, i) => {
      const grows = (kind: number, density: number) => {
        if (!kinds.has(kind))
          kinds.set(
            kind,
            planet.biomes.map(() => 0),
          );
        kinds.get(kind)![i] += density;
      };
      if (this.options.grass > 0 && spec.grass > 0.02) grows(GRASS, spec.grass);
      for (const f of spec.flora) grows(FLORA_KINDS.indexOf(f.kind), f.density);
    });
    this.species = this.params
      ? [...kinds].map(([kind, densities]) => {
          const spacing = kind === GRASS ? GRASS_SPACING : FLORA_SPACING[FLORA_KINDS[kind]];
          const height = this.options.heightOf(kind);
          return {
            kind,
            densities,
            spacing,
            height,
            size: spacing * TILE,
            reach:
              kind === GRASS
                ? this.options.grass
                : Math.max(floraReach(FLORA_KINDS[kind]) * this.options.reach, 40),
            split: Math.max(height * SPLIT, 26),
            detail: kind === GRASS ? 0.08 : (DETAIL[FLORA_KINDS[kind]] ?? 2),
            chunks: [],
            eye: null,
          };
        })
      : [];
  }

  /**
   * Follow the eye (body frame, planet radii). Returns the chunks to place
   * now: at most `budget` of them, and no more than fit into about `patience`
   * milliseconds.
   */
  update(planet: PlanetData, eye: Vec3, now: number, budget: number, patience = Infinity): Chunk[] {
    if (planet !== this.planet) this.reset(planet);
    const { params } = this;
    if (!params) return [];
    const { meters } = planet;
    const r = Math.hypot(eye[0], eye[1], eye[2]);
    const dir: Vec3 = [eye[0] / r, eye[1] / r, eye[2] / r];
    const ground = Math.max(terrainHeight(params, dir[0], dir[1], dir[2], 8), 0);
    const altitude = Math.max(r - 1 - ground, 0) * meters;
    let moved = false;
    for (const s of this.species) {
      if (s.eye && distance(s.eye, eye) * meters < s.size * 0.2) continue;
      s.eye = [...eye];
      this.gather(s, dir, altitude, meters);
      moved = true;
    }
    if (moved) {
      const reach = new Map(this.species.map((s) => [s.kind, s.reach]));
      const urgency = (c: Chunk) => c.distance / reach.get(c.kind)!;
      this.fresh = this.species
        .flatMap((s) => s.chunks.filter((c) => c.state === 'new'))
        .toSorted((a, b) => urgency(a) - urgency(b));
    }
    return this.settle(now, budget, patience, meters);
  }

  /** List every chunk of one kind within reach, a little ahead of the eye. */
  private gather(s: Species, dir: Vec3, altitude: number, meters: number) {
    const old = s.chunks;
    s.chunks = [];
    for (const c of old) c.wanted = false;
    // Wide enough to still hold when the eye has moved on for a while.
    const reach = s.reach + s.size * 0.3;
    if (altitude < reach) {
      const wide = Math.sqrt(reach * reach - altitude * altitude);
      const half = s.size * 0.85;
      const cells = Math.max(TILE, Math.round(((Math.PI / 2) * meters) / s.spacing));
      const count = Math.ceil(cells / TILE);
      // Cells shrink to 0.7 of their size toward the edges of a face.
      const span = (wide + half) / (s.size * 0.7);
      FACES.forEach(([N, U, V], face) => {
        const dn = dot(dir, N);
        if (dn < 0.5) return;
        const at = (axis: Vec3) =>
          (((Math.atan(dot(dir, axis) / dn) * 4) / Math.PI + 1) / 2) * (cells / TILE);
        const [cu, cv] = [at(U), at(V)];
        for (let v = Math.max(0, Math.floor(cv - span)); v <= Math.min(count - 1, cv + span); v++)
          for (
            let u = Math.max(0, Math.floor(cu - span));
            u <= Math.min(count - 1, cu + span);
            u++
          ) {
            const place = (i: number) => -1 + ((i + 0.5) * TILE * 2) / cells;
            const origin = faceDirection(face, place(u), place(v));
            const away = distance(origin, dir) * meters;
            if (away - half > wide) continue;
            const key = (((s.kind + 1) * 8 + face) * 65536 + u) * 65536 + v;
            let chunk = this.chunks.get(key);
            if (!chunk) {
              chunk = {
                key,
                kind: s.kind,
                face,
                u,
                v,
                cells,
                origin,
                distance: 0,
                tile: -1,
                state: 'new',
                wanted: true,
                middle: origin,
                bound: 0,
                spots: NO_SPOTS,
                places: NO_PLACES,
                slack: 0,
                born: -Infinity,
              };
              this.chunks.set(key, chunk);
            }
            chunk.wanted = true;
            chunk.distance = Math.hypot(Math.max(away - half, 0), altitude);
            this.idle.delete(chunk);
            s.chunks.push(chunk);
          }
      });
      s.chunks.sort((a, b) => a.distance - b.distance);
    }
    for (const c of old) {
      if (c.wanted) continue;
      if (c.tile < 0) this.chunks.delete(c.key);
      else this.idle.add(c);
    }
  }

  /** Look at the most urgent new chunks: barren, or due to be placed. */
  private settle(now: number, budget: number, patience: number, meters: number): Chunk[] {
    const jobs: Chunk[] = [];
    const of = new Map(this.species.map((s) => [s.kind, s]));
    const start = performance.now();
    let done = 0;
    while (
      done < this.fresh.length &&
      jobs.length < budget &&
      (done === 0 || performance.now() - start < patience)
    ) {
      const c = this.fresh[done];
      const s = of.get(c.kind)!;
      const density = this.density(s, c, meters);
      if (density > TRACE) this.sow(s, c, density, meters);
      if (!c.spots.length) {
        c.state = 'barren';
        done++;
        continue;
      }
      const tile = this.takeTile();
      if (tile < 0) break;
      c.tile = tile;
      c.state = 'placed';
      c.born = c.distance < s.reach * 0.85 ? now : -Infinity;
      jobs.push(c);
      done++;
    }
    if (done) this.fresh = this.fresh.slice(done);
    return jobs;
  }

  private takeTile() {
    const tile = this.free.pop();
    if (tile !== undefined) return tile;
    for (const c of this.idle) {
      this.idle.delete(c);
      this.chunks.delete(c.key);
      return c.tile;
    }
    return -1;
  }

  /** The highest density this kind can reach anywhere in the chunk. */
  private density(s: Species, c: Chunk, meters: number) {
    if (s.size > VAST) return Math.max(...s.densities);
    const count = Math.ceil(((Math.PI / 2) * meters) / PROBE);
    const from = (i: number) => Math.floor(((i * TILE) / c.cells) * count);
    const to = (i: number) => Math.ceil((((i + 1) * TILE) / c.cells) * count);
    let most = 0;
    for (let j = from(c.v); j <= to(c.v); j++)
      for (let i = from(c.u); i <= to(c.u); i++) {
        const shares = this.probe(c.face, i, j, count);
        let density = 0;
        for (let b = 0; b < shares.length; b++) density += shares[b] * s.densities[b];
        most = Math.max(most, density);
      }
    // Between two probes it may be a little higher still.
    return most * 1.1 + (most > 0.002 ? 0.01 : 0);
  }

  /** The share of every biome at a point of the probing grid. */
  private probe(face: number, i: number, j: number, count: number) {
    const key = (face * 65536 + i) * 65536 + j;
    let shares = this.probes.get(key);
    if (!shares) {
      if (this.probes.size > 20000) this.probes.clear();
      const d = faceDirection(face, -1 + (2 * i) / count, -1 + (2 * j) / count);
      const { weights } = biomeAt(this.params!, d[0], d[1], d[2]);
      const total = weights.reduce((sum, w) => sum + w, 0) || 1;
      shares = Float32Array.from(weights, (w) => w / total);
      this.probes.set(key, shares);
    }
    return shares;
  }

  /**
   * Find the cells where the placement pass may put a plant. It has the last
   * word (slopes, water, the exact biome), but most cells stay empty, and the
   * GPU should not spend a mesh on each of them. Same numbers as in
   * `floraPlacementProgram`: change both together.
   */
  private sow(s: Species, c: Chunk, density: number, meters: number) {
    // The ground at nine points; plants in between stand on a blend of them.
    const ground = this.ground;
    const at = (i: number, k: number) => -1 + ((i * TILE + k) * 2) / c.cells;
    let [low, high] = [Infinity, -Infinity];
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 3; x++) {
        const d = faceDirection(c.face, at(c.u, x * 8), at(c.v, y * 8));
        const h = terrainHeight(this.params!, d[0], d[1], d[2], 8);
        ground[y * 3 + x] = h;
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
    // On cliffs and across whole valleys a blend is no good: ask for each one.
    const exact = s.size > VAST / 2 || (high - low) * meters > s.size * 0.35;
    const slack = exact ? 2 / meters : (high - low) * 0.35 + (s.size * 0.04) / meters;
    if (this.planet!.water !== 'none' && high + slack < 0) return;

    const salt = s.kind + 7 + c.face * 101;
    const scale = meters / patchSize(s.kind);
    const offset = s.kind * 17.3;
    const spots: number[] = [];
    const places: number[] = [];
    for (let k = 0; k < TILE * TILE; k++) {
      const [x, y] = [k % TILE, k >> 4];
      const [iu, iv] = [c.u * TILE + x, c.v * TILE + y];
      if (iu >= c.cells || iv >= c.cells) continue;
      const [du, dv, chance] = plantHash(iu, iv, salt);
      if (chance > density * 1.75) continue;
      const [fu, fv] = [x + du, y + dv];
      const d = faceDirection(c.face, at(c.u, fu), at(c.v, fv));
      const [px, py, pz] = [d[0] * scale + offset, d[1] * scale + offset, d[2] * scale + offset];
      const clump = gnoise(px, py, pz) + gnoise(px * 2.7, py * 2.7, pz * 2.7) * 0.35;
      const t = Math.min(Math.max((clump + (density - 0.4) * 0.5 + 0.32) / 0.7, 0), 1);
      // A hair more than the shader's: rounding must not lose a plant.
      if (chance > density * (0.2 + 1.55 * t * t * (3 - 2 * t))) continue;
      const [gx, gy] = [Math.min(fu >> 3, 1), Math.min(fv >> 3, 1)];
      const [rx, ry] = [fu / 8 - gx, fv / 8 - gy];
      const g = gy * 3 + gx;
      const blend =
        (ground[g] * (1 - rx) + ground[g + 1] * rx) * (1 - ry) +
        (ground[g + 3] * (1 - rx) + ground[g + 4] * rx) * ry;
      const h = 1 + (exact ? terrainHeight(this.params!, d[0], d[1], d[2], 8) : blend);
      spots.push(k);
      places.push(d[0] * h - c.origin[0], d[1] * h - c.origin[1], d[2] * h - c.origin[2]);
      low = Math.min(low, h - 1);
      high = Math.max(high, h - 1);
    }
    const middle = 1 + (low + high) / 2;
    c.middle = [c.origin[0] * middle, c.origin[1] * middle, c.origin[2] * middle];
    c.bound =
      Math.hypot(s.size * 0.85, ((high - low) / 2) * meters + s.height * LARGEST) / meters + slack;
    c.slack = slack;
    c.spots = Uint8Array.from(spots);
    c.places = Float32Array.from(places);
  }

  private ground = new Float64Array(9);

  /** The plants of one kind to draw this frame, chunk by chunk from the eye. */
  select(s: Species, view: FloraView): Selection {
    const out = this.selection;
    out.chunks = [];
    for (const list of [out.near, out.far, out.nearShadow, out.farShadow, out.distantShadow])
      list.count = 0;
    const { meters } = this.planet!;
    const { eye } = view;
    const { right, up, forward } = view.basis;
    const wide = view.tanHalf * view.aspect;
    // A sphere reaches this much further sideways past a slanted edge.
    const [reachX, reachY] = [Math.hypot(1, wide), Math.hypot(1, view.tanHalf)];
    const inside = (x: number, y: number, z: number, radius: number) => {
      const depth = x * forward[0] + y * forward[1] + z * forward[2];
      if (depth < -radius) return false;
      const ahead = Math.max(depth, 0);
      return (
        Math.abs(x * right[0] + y * right[1] + z * right[2]) < ahead * wide + radius * reachX &&
        Math.abs(x * up[0] + y * up[1] + z * up[2]) < ahead * view.tanHalf + radius * reachY
      );
    };
    // Shadows of small plants are lost in the map a few steps away, those of
    // tall ones reach into view from well outside it when the sun is low.
    const casts = s.kind !== GRASS && view.shadow > 0;
    const cast = casts ? Math.min(view.shadow, s.height * 30 + 20) / meters : 0;
    const distant = casts && view.farShadow && s.height > LOW_GROWTH;
    const pixel = (2 * view.tanHalf) / view.height;
    out.reach = Math.min(s.reach, s.detail / pixel);
    const [reach, split] = [out.reach / meters, s.split / meters];
    const tall = (s.height * LARGEST) / meters;
    const long = casts ? (s.height * 6) / meters : 0;
    for (const c of s.chunks) {
      if (c.tile < 0) continue;
      const [mx, my, mz] = [c.middle[0] - eye[0], c.middle[1] - eye[1], c.middle[2] - eye[2]];
      if (Math.hypot(mx, my, mz) - c.bound > reach) continue;
      if (!inside(mx, my, mz, c.bound + long)) continue;
      const index = out.chunks.length;
      if (index === FLORA_CHUNKS) break;
      const [ox, oy, oz] = [c.origin[0] - eye[0], c.origin[1] - eye[1], c.origin[2] - eye[2]];
      const radius = tall + c.slack;
      const farthest = (reach + c.slack) ** 2;
      let used = false;
      for (let i = 0; i < c.spots.length; i++) {
        const x = c.places[i * 3] + ox;
        const y = c.places[i * 3 + 1] + oy;
        const z = c.places[i * 3 + 2] + oz;
        const d2 = x * x + y * y + z * z;
        if (d2 > farthest || !inside(x, y, z, radius + long)) continue;
        const spot = index * 256 + c.spots[i];
        const near = d2 < split * split;
        used = true;
        if (long === 0 || inside(x, y, z, radius)) (near ? out.near : out.far).push(spot);
        if (d2 < cast * cast) (near ? out.nearShadow : out.farShadow).push(spot);
        if (distant) out.distantShadow.push(spot);
      }
      if (used) out.chunks.push(c);
    }
    return out;
  }

  /** How far a chunk's plants have grown up, 0..1. */
  grown(c: Chunk, now: number) {
    return Math.min(Math.max((now - c.born) / GROW, 0), 1);
  }
}

/** Size in metres of the groves and clearings of a kind; see the placement shader. */
function patchSize(kind: number) {
  if (kind === GRASS) return 16;
  if (TREES.has(kind)) return 75;
  return STONES.has(kind) ? 34 : 26;
}

function dot(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function distance(a: Vec3, b: Vec3) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
