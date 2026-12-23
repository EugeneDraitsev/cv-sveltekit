import { uniformBlock } from '../gpu/blocks';

/** Galaxy-space camera and look parameters (galaxy volume and star passes). */
export const GalaxyBlock = uniformBlock('GalaxyParams', {
  /** xyz: eye in galaxy space, w: tan(fov / 2). */
  eye: 'vec4',
  right: 'vec4',
  up: 'vec4',
  forward: 'vec4',
  /** target width, height, time (s), aspect. */
  viewport: 'vec4',
  /** exposure, bloom, nebula, dust. */
  look: 'vec4',
  /** volume steps, galaxy angle, disk thickness, star brightness. */
  detail: 'vec4',
  /** atlas tile x, slices, tile z, tiles per row. */
  volume: 'vec4',
  /** atlas width, height, galaxy-star visibility, sky-star visibility. */
  atlas: 'vec4',
  /** xyz: galaxy-space position of the system being entered, w: its fade (0..1). */
  focus: 'vec4',
  /**
   * x: galaxy brightness (eye adaptation inside a system), y: background star field strength,
   * z: the deep sky's turn about its tilted axis (radians), w: the sky's own clock (seconds),
   * which runs only while the scene plays (star shimmer, cloud flow).
   */
  adapt: 'vec4',
  /**
   * x: render pixels per CSS pixel (1 at DPR 1, about 1.5 on a phone). Star
   * footprints and energies are set in CSS pixels, so a star looks the same
   * on every screen density, how far the system overview has turned from its
   * usual side, brightness of the deep sky's stars and of its gas.
   */
  screen: 'vec4',
  /**
   * The nebula of the star system in view: broad gas colour and its strength,
   * second gas colour and the turn of the field, filament colour and cover.
   */
  nebulaA: 'vec4',
  nebulaB: 'vec4',
  nebulaC: 'vec4',
  /** A black hole's direction from the eye, w: its squared Einstein angle (0: none). */
  lens: 'vec4',
});

/** A star system around the eye: every position is relative to the camera. */
export const SystemBlock = uniformBlock('SystemParams', {
  /** w: tan(fov / 2). */
  eye: 'vec4',
  right: 'vec4',
  up: 'vec4',
  forward: 'vec4',
  /** target width, height, time, aspect. */
  viewport: 'vec4',
  /** stars, planets, moons, rings. */
  counts: 'vec4',
  /** planet drawn as a mesh instead (-1: none), unused, orbit-line alpha, selected planet. */
  options: 'vec4',
  /**
   * Glare of each star (x, y): 1 in space; from the ground it fades once the
   * star has set. z: brightness of the disks, turned down under an open sky.
   */
  glare: 'vec4',
  /** System origin relative to the eye. */
  origin: 'vec4',
  stars: ['vec4', 2],
  /** w: kind (0 star, 1 black hole, 2 pulsar). */
  starColor: ['vec4', 2],
  planets: ['vec4', 8],
  /** data row, orbit radius, cloud drift, aurora strength. */
  planetInfo: ['vec4', 8],
  axisX: ['vec4', 8],
  axisY: ['vec4', 8],
  axisZ: ['vec4', 8],
  moons: ['vec4', 16],
  moonInfo: ['vec4', 16],
  rings: ['vec4', 8],
  ringNormal: ['vec4', 8],
  /** Asteroid belt: inner and outer radius, cell count round it, turn (radians). */
  belt: 'vec4',
  /** Belt colour, w: opacity (0: no belt). */
  beltColor: 'vec4',
  /** Comet head relative to the eye, w: its size (0: none). */
  comet: 'vec4',
  /** Directions of the ion and dust tails, w: their lengths. */
  cometIon: 'vec4',
  cometDust: 'vec4',
});

/** The planet the camera is on (body frame, planet radius = 1). */
export const PlanetBlock = uniformBlock('PlanetParams', {
  /** xyz: eye in the body frame, w: tan(fov / 2). */
  eye: 'vec4',
  right: 'vec4',
  up: 'vec4',
  forward: 'vec4',
  /** target width, height, time, aspect. */
  viewport: 'vec4',
  /** Sun directions (body frame) with intensity, and their colours. */
  sun0: 'vec4',
  sun0Color: 'vec4',
  sun1: 'vec4',
  sun1Color: 'vec4',
  /** data row, patch resolution, atlas slot size, slots per atlas row. */
  info: 'vec4',
  /** log-depth scale, 1 / log2(1 + far·scale), skirt depth, liquid kind (0 none). */
  clip: 'vec4',
  /** Moon direction (body frame), illuminated fraction. */
  moon: 'vec4',
  /** cloud drift angle, cloud altitude (radii), cover, thickness (radii). */
  cloud: 'vec4',
  /** x: altitude in radii, y: daylight 0..1, zw: patch atlas size in texels. */
  state: 'vec4',
  /** Light-space basis (z points at the sun), body frame. */
  shadowX: 'vec4',
  shadowY: 'vec4',
  shadowZ: 'vec4',
  /** Per cascade: light-space centre relative to the eye, half extent (radii). */
  cascade0: 'vec4',
  cascade1: 'vec4',
  /** depth range (radii), map size (texels), enabled, unused. */
  shadow: 'vec4',
  /**
   * x: weight of the surface renderer against the orbital sphere drawn
   * beneath it (0..1), for a cross-fade between the two in flight.
   * y: how far trees are drawn, in metres.
   */
  handoff: 'vec4',
  /** Aurora: colour and strength. */
  aurora: 'vec4',
  /** What drifts in the air: kind (0 none, 1 snow, 2 rain, 3 embers, 4 spores, 5 dust), amount, eye offset wrap (m), unused. */
  weather: 'vec4',
  weatherColor: 'vec4',
  /** The eye in metres along the local east, up and north axes, wrapped for the weather's grid. */
  weatherEye: 'vec4',
  weatherEast: 'vec4',
  weatherNorth: 'vec4',
  /** The eye's velocity (metres a second) along the same axes, and its speed. */
  weatherFlow: 'vec4',
});

/** Which shadow cascade a depth-only draw renders. */
export const CascadeBlock = uniformBlock('CascadeParams', {
  cascade: 'vec4',
});

/** Chunks of plants placed in one pass at most. */
export const FLORA_JOBS = 64;
/** Chunks of plants in one draw at most. */
export const FLORA_CHUNKS = 128;

/** Chunks to lay out in the placement atlas. */
export const FloraPlaceBlock = uniformBlock('FloraPlaceParams', {
  /** first texel of the tile (x, y), flora kind (-1: grass), unused. */
  tile: ['vec4', FLORA_JOBS],
  /** first cell (u, v), cells per face edge, cube face. */
  cell: ['vec4', FLORA_JOBS],
  /** direction of the chunk's middle, |F| of its cube point. */
  origin: ['vec4', FLORA_JOBS],
  /** atlas size, metres per radius, height octaves, cells along a chunk. */
  params: 'vec4',
});

/** The plants of one kind that a frame shows; its draws share it. */
export const FloraDrawBlock = uniformBlock('FloraDraw', {
  /** flora kind (-1: grass), reach (radii), metres per radius, atlas size in tiles. */
  layer: 'vec4',
  /** middle of the chunk minus eye (radii), 2 × tile + how grown up (0..1). */
  chunks: ['vec4', FLORA_CHUNKS],
});

export const PostBlock = uniformBlock('PostParams', {
  /** HDR target width, height, time, unused. */
  viewport: 'vec4',
  /** exposure, bloom strength, edge smoothing (0..1), unused. */
  look: 'vec4',
  /** page colour space's black is lifted to (sRGB), vignette strength. */
  paper: 'vec4',
});
