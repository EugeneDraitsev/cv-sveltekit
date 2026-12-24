import { gazeFrom, type Pose } from './camera';
import {
  add,
  clamp,
  cross,
  damp,
  dot,
  ease,
  length,
  lerp,
  normalize,
  perpendicular,
  quatConj,
  quatFromView,
  quatSlerp,
  quatView,
  rotateAxis,
  quatDot,
  quatFromTo,
  quatMul,
  quatNeg,
  quatRotate,
  scale,
  slerp,
  smoothstep,
  sub,
  type Quat,
  type Vec3,
} from './math';
import type { PlanetData } from '../world/system';
import { biomeAt, terrainHeight, terrainParams, type TerrainParams } from '../world/terrain';

export interface FlightInput {
  forward: number;
  strafe: number;
  vertical: number;
  boost: boolean;
  /** Look deltas in pixels since the last frame. */
  lookX: number;
  lookY: number;
  jump: boolean;
}

export const emptyInput = (): FlightInput => ({
  forward: 0,
  strafe: 0,
  vertical: 0,
  boost: false,
  lookX: 0,
  lookY: 0,
  jump: false,
});

/** Eye heights above the ground, in metres. */
const WALK_EYE = 1.7;
const FLY_EYE = 2.2;
/** How far ahead of a flying camera the terrain is felt, in seconds. */
const FEELERS = [0.1, 0.2, 0.32, 0.45, 0.62, 0.8, 1, 1.3];
/** Slopes (rise over run) a walker slows down on, and cannot climb. */
const STEEP = [0.9, 1.7] as const;
/** Field of view at rest, and what full boost adds to it. */
const FOV = 62;
const BOOST_FOV = 7;

/**
 * Free camera on a planet, in its body frame (radius = 1). Flying is a
 * damped drone whose speed scales with height above ground and which rises
 * ahead of the terrain in its way; walking adds gravity, jumps and a fixed
 * eye height. The ground comes from the same terrain function the GPU draws
 * (world/terrain.ts).
 */
export class PlanetRig {
  position: Vec3 = [0, 1.001, 0];
  velocity: Vec3 = [0, 0, 0];
  /** Unit tangent heading, kept perpendicular to the local vertical. */
  heading: Vec3 = [1, 0, 0];
  pitch = -0.05;
  roll = 0;
  fov = 62;
  walking = false;
  grounded = false;
  speedLevel = 1;
  readonly params: TerrainParams;
  readonly meters: number;
  private lookVelocity = [0, 0];
  /**
   * The eye's offset from the body, in radii: steps and bumps move the body
   * at once and the eye catches up over a few frames.
   */
  private lift = 0;

  constructor(readonly planet: PlanetData) {
    this.params = terrainParams(planet);
    this.meters = planet.meters;
  }

  /** Ground (or liquid) surface height in planet radii under direction `n`. */
  ground(n: Vec3) {
    const h = terrainHeight(this.params, n[0], n[1], n[2], 10);
    return this.planet.water !== 'none' ? Math.max(h, 0) : h;
  }

  /** Metres above the surface. */
  get altitude() {
    const r = length(this.position);
    return (r - 1 - this.ground(scale(this.position, 1 / r))) * this.meters;
  }

  get up(): Vec3 {
    return normalize(this.position);
  }

  /** Index of the biome underfoot. */
  biomeIndex() {
    const n = this.up;
    return biomeAt(this.params, n[0], n[1], n[2]).index;
  }

  biomeName() {
    const n = this.up;
    const index = this.biomeIndex();
    const h = terrainHeight(this.params, n[0], n[1], n[2]);
    if (h < 0 && this.planet.water !== 'none') {
      return {
        water: 'Open ocean',
        lava: 'Lava sea',
        ice: 'Frozen sea',
        acid: 'Acid sea',
        none: '',
      }[this.planet.water];
    }
    return this.planet.biomes[index]?.name ?? this.planet.label;
  }

  /** Look and movement for one frame. */
  update(input: FlightInput, dt: number) {
    const up = this.up;
    // Parallel-transport the heading into the new tangent plane.
    this.heading = normalize(sub(this.heading, scale(up, dot(this.heading, up))));
    if (!Number.isFinite(this.heading[0])) this.heading = perpendicular(up);

    // Smoothed look.
    const k = damp(18, dt);
    this.lookVelocity[0] += (input.lookX - this.lookVelocity[0]) * k;
    this.lookVelocity[1] += (input.lookY - this.lookVelocity[1]) * k;
    // Uneven pointer deltas are smoothed; over a drag the total turn still
    // equals the total input.
    const yaw = -this.lookVelocity[0] * 0.0042;
    this.heading = normalize(rotateAxis(this.heading, up, yaw));
    this.pitch = clamp(this.pitch - this.lookVelocity[1] * 0.0042, -1.45, 1.45);

    const right = normalize(cross(this.heading, up));
    const altitude = Math.max(this.altitude, 0);
    if (this.walking) this.walk(input, up, right, altitude, dt);
    else this.fly(input, up, right, altitude, yaw, dt);
    this.position = add(this.position, scale(this.velocity, dt));
    const speed = length(this.velocity) * this.meters;
    const boosting = input.boost && !this.walking ? smoothstep(20, 160, speed) : 0;
    this.fov += (FOV + BOOST_FOV * boosting - this.fov) * damp(2.5, dt);
    this.lift -= this.lift * damp(this.walking ? 11 : 6, dt);
    this.collide(dt);
  }

  private walk(input: FlightInput, up: Vec3, right: Vec3, altitude: number, dt: number) {
    let speed = (input.boost ? 14 : 6) / this.meters;
    let wish = add(scale(this.heading, input.forward), scale(right, input.strafe));
    const effort = Math.min(length(wish), 1);
    if (effort > 1e-3) {
      wish = normalize(wish);
      // Steep ground slows a climb and a cliff stops it.
      const reach = 1.6 / this.meters;
      const ahead = this.ground(normalize(add(this.up, scale(wish, reach))));
      const rise = (ahead - this.ground(this.up)) / reach;
      speed *= effort * (1 - smoothstep(STEEP[0], STEEP[1], rise));
    }
    const target = scale(wish, effort > 1e-3 ? speed : 0);
    const vertical = dot(this.velocity, up);
    const horizontal = sub(this.velocity, scale(up, vertical));
    const blended = add(
      horizontal,
      scale(sub(target, horizontal), damp(this.grounded ? 10 : 1.5, dt)),
    );
    // Dropped from high up, the fall is quick but always ends in a soft
    // landing: its speed limit shrinks with the height left.
    const pull = 9.8 * (1 + altitude / 20);
    const limit = -(6 + altitude * 1.1);
    let vy = Math.max(vertical * this.meters - pull * dt, limit) / this.meters;
    if (input.jump && this.grounded) vy = 5.2 / this.meters;
    this.velocity = add(blended, scale(up, vy));
    this.roll += (0 - this.roll) * damp(6, dt);
  }

  private fly(
    input: FlightInput,
    up: Vec3,
    right: Vec3,
    altitude: number,
    yaw: number,
    dt: number,
  ) {
    // Faster the higher you are; boost for crossing continents.
    const base =
      clamp(10 + Math.sqrt(altitude) * 4 + altitude * 0.04, 8, 3000) *
      (input.boost ? 4 : 1) *
      this.speedLevel;
    const speed = base / this.meters;
    const forward = add(scale(this.heading, Math.cos(this.pitch)), scale(up, Math.sin(this.pitch)));
    const target = add(
      add(scale(forward, input.forward * speed), scale(right, input.strafe * speed)),
      scale(up, input.vertical * speed),
    );
    this.velocity = add(this.velocity, scale(sub(target, this.velocity), damp(3.2, dt)));
    this.rideTerrain(up, dt);
    const bank = -input.strafe * 0.07 - yaw * 4;
    this.roll += (clamp(bank, -0.35, 0.35) - this.roll) * damp(4, dt);
  }

  /**
   * Feel for the ground ahead and start climbing before it arrives, so a low
   * pass flows over ridges and cliffs instead of bouncing off them.
   */
  private rideTerrain(up: Vec3, dt: number) {
    const vertical = dot(this.velocity, up);
    const level = sub(this.velocity, scale(up, vertical));
    const pace = length(level) * this.meters;
    if (pace < 2 && vertical >= 0) return;
    const r = length(this.position);
    // Faster passes keep a little more air under the camera.
    const clearance = (FLY_EYE + Math.min(pace * 0.05, 8)) / this.meters;
    let climb = -Infinity;
    for (const seconds of FEELERS) {
      const n = normalize(add(this.position, scale(level, seconds)));
      climb = Math.max(climb, (1 + this.ground(n) + clearance - r) / seconds);
    }
    if (vertical < climb) {
      this.velocity = add(this.velocity, scale(up, (climb - vertical) * damp(9, dt)));
    }
  }

  /** Keep the eye above ground; walking glues the feet to it. */
  collide(dt = 1 / 60) {
    const r = length(this.position);
    const n = scale(this.position, 1 / r);
    const eye = (this.walking ? WALK_EYE : FLY_EYE) / this.meters;
    const floor = 1 + this.ground(n) + eye;
    const vertical = dot(this.velocity, n);
    const wasGrounded = this.grounded;
    this.grounded = false;
    // Going downhill the feet follow the ground instead of hopping down it.
    const pace = length(sub(this.velocity, scale(n, vertical)));
    const step = 0.25 / this.meters + pace * dt * 1.8;
    const follows = this.walking && wasGrounded && vertical <= 0 && r - floor < step;
    if (r < floor || follows) {
      this.position = scale(n, floor);
      // The eye takes the step over a few frames (but never below the ground).
      const room = (eye - 0.6 / this.meters) * 0.9;
      this.lift = clamp(this.lift + (r - floor), -room, room * 2);
      if (vertical < 0 || follows) this.velocity = sub(this.velocity, scale(n, vertical));
      this.grounded = true;
    }
  }

  pose(): Pose {
    const up = this.up;
    const forward = normalize(
      add(scale(this.heading, Math.cos(this.pitch)), scale(up, Math.sin(this.pitch))),
    );
    const right = normalize(cross(forward, up));
    const camUp = cross(right, forward);
    const c = Math.cos(this.roll);
    const s = Math.sin(this.roll);
    return {
      eye: add(this.position, scale(up, this.lift)),
      forward,
      up: normalize(add(scale(camUp, c), scale(right, s))),
      fov: this.fov,
    };
  }

  /** Adopt a pose (e.g. the end of a landing flight). */
  adopt(pose: Pose) {
    this.position = [...pose.eye];
    const up = this.up;
    const f = normalize(pose.forward);
    const tangent = sub(f, scale(up, dot(f, up)));
    this.heading = length(tangent) > 1e-6 ? normalize(tangent) : perpendicular(up);
    this.pitch = Math.asin(clamp(dot(f, up), -1, 1));
    this.roll = 0;
    this.velocity = [0, 0, 0];
    this.lift = 0;
    this.lookVelocity = [0, 0];
    this.fov = pose.fov;
  }
}

/** A good arrival point: daylight, dry land, gentle slope, a rich biome. */
export function chooseLandingSite(
  planet: PlanetData,
  sun: Vec3,
  near: Vec3,
  /** Prefer headings close to this (e.g. the incoming camera's screen-up). */
  prefer?: Vec3,
): { site: Vec3; heading: Vec3 } {
  const params = terrainParams(planet);
  const side = perpendicular(sun);
  let best: Vec3 = normalize(add(sun, side));
  let bestScore = -Infinity;
  for (let i = 0; i < 72; i++) {
    const elevation = (25 + (i % 6) * 9) * (Math.PI / 180);
    const around = (i / 72) * Math.PI * 2 * 7.3;
    const axis = rotateAxis(side, sun, around);
    const n = normalize(rotateAxis(sun, axis, Math.PI / 2 - elevation));
    if (Math.abs(n[1]) > 0.8) continue;
    const h = terrainHeight(params, n[0], n[1], n[2], 7);
    const land = h > 0 || planet.water === 'none';
    // The ground under the camera should be walkable, the view around it not.
    const step = 0.0004;
    const t = perpendicular(n);
    const b = cross(n, t);
    const hx = terrainHeight(params, ...normalize(add(n, scale(t, step))), 7);
    const hy = terrainHeight(params, ...normalize(add(n, scale(b, step))), 7);
    const slope = (Math.hypot(hx - h, hy - h) / step) * 1.4;
    let low = h;
    let high = h;
    for (let k = 0; k < 8; k++) {
      const d = rotateAxis(t, n, (k * Math.PI) / 4);
      const far = terrainHeight(params, ...normalize(add(n, scale(d, 0.018))), 6);
      low = Math.min(low, far);
      high = Math.max(high, far);
    }
    const relief = Math.min((high - low) * planet.meters, 1600) / 400;
    // Grand relief belongs in the view, not right beside the camera: a
    // spire or cliff within a few hundred metres fills half the screen.
    let wall = 0;
    for (let k = 0; k < 8; k++) {
      const d = rotateAxis(t, n, (k * Math.PI) / 4 + 0.39);
      for (const distM of [150, 400, 800]) {
        const rise =
          (terrainHeight(params, ...normalize(add(n, scale(d, distM / planet.meters))), 7) - h) *
          planet.meters;
        wall = Math.max(wall, rise - distM * 0.6);
      }
    }
    const { index } = biomeAt(params, n[0], n[1], n[2]);
    const biome = planet.biomes[index];
    const richness = biome
      ? biome.spec.flora.reduce((s, f) => s + f.density, 0) + biome.spec.grass
      : 0;
    const score =
      (land ? 2 : -3) +
      richness * 0.6 +
      relief -
      Math.max(0, slope - 0.25) * 8 -
      Math.max(0, wall) / 60 -
      Math.abs(elevation - 0.6) * 0.5 +
      dot(n, near) * 0.4 +
      (i % 7) * 0.01;
    if (score > bestScore) {
      bestScore = score;
      best = n;
    }
  }
  return { site: best, heading: viewHeading(params, planet.meters, best, sun, prefer) };
}

/** Camera height above the ground right after landing, in metres. */
export const LANDING_EYE_HEIGHT = 38;

const VIEW_SAMPLES = [40, 90, 180, 350, 650, 1100, 1800, 2900, 4500, 7000];

/**
 * Face the most dramatic open direction: distant relief that rises above the
 * near horizon, never a wall right in front of the camera, and the sun from
 * the side if possible.
 */
function viewHeading(
  params: TerrainParams,
  meters: number,
  site: Vec3,
  sun: Vec3,
  prefer?: Vec3,
): Vec3 {
  const t = perpendicular(site);
  const toSun = normalize(sub(sun, scale(site, dot(sun, site))));
  const eyeM = terrainHeight(params, ...site, 8) * meters + LANDING_EYE_HEIGHT;
  let heading = normalize(rotateAxis(toSun, site, 1.1));
  let bestView = -Infinity;
  for (let k = 0; k < 16; k++) {
    const d = rotateAxis(t, site, (k * Math.PI) / 8);
    let horizon = -1;
    let blocked = 0;
    let drama = 0;
    for (const distM of VIEW_SAMPLES) {
      const n = normalize(add(site, scale(d, distM / meters)));
      const drop = (distM * distM) / (2 * meters);
      const angle = Math.atan2(terrainHeight(params, ...n, 7) * meters - eyeM - drop, distM);
      if (distM < 600) blocked = Math.max(blocked, angle - 0.12);
      else if (angle > horizon) drama += Math.min(angle - Math.max(horizon, -0.06), 0.3);
      horizon = Math.max(horizon, angle);
    }
    // Side light shows relief best; looking into the sun washes the view out.
    const facing = dot(d, toSun);
    // Facing where the incoming camera's screen-up points means the landing
    // needs little roll.
    const aligned = prefer ? dot(d, prefer) * 1.3 : 0;
    const view =
      drama * 4 -
      Math.max(0, blocked) * 12 -
      Math.max(0, facing) * 0.9 -
      Math.abs(facing) * 0.25 +
      aligned;
    if (view > bestView) {
      bestView = view;
      heading = d;
    }
  }
  return heading;
}

/** Turning directions fixed at the start of a landing; see planetFlightPose. */
export interface FlightMemo {
  first?: Vec3;
  turn?: Quat;
}

/**
 * A landing path between two body-frame poses. Altitude moves in log space
 * (so 30 000 km and 30 m feel alike), the ground track turns early while
 * high, and the gaze tilts from the planet to the horizon at the end. The
 * view turns as a quaternion: looking straight down with a radial `up` would
 * otherwise make the roll spin.
 */
export function planetFlightPose(
  from: Pose,
  to: Pose,
  t: number,
  groundAt: (n: Vec3) => number,
  /** Added to the path at time t to go round whatever is in the way. */
  detour: Vec3 = [0, 0, 0],
  /**
   * Remembers which way the view turns for one flight. `from` may turn a
   * little while the flight runs (it is fixed in space, the planet spins), and
   * picking the way afresh each frame could then flip it.
   */
  memo: FlightMemo = {},
): Pose {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const ra = length(from.eye);
  const rb = length(to.eye);
  const da = scale(from.eye, 1 / ra);
  const db = scale(to.eye, 1 / rb);
  const altA = Math.max(ra - 1, 1e-7);
  const altB = Math.max(rb - 1, 1e-7);
  const start = quatFromView(from.forward, from.up);
  const final = quatFromView(to.forward, to.up);
  // Where the site first lies, as the camera sees it.
  memo.first ??= quatRotate(quatConj(start), normalize(sub(db, from.eye)));
  const gaze = gazeFrom(from, quatRotate(start, memo.first));
  // A planet behind the camera takes longer to turn to than one ahead.
  const swing = lerp(0.32, 0.56, landingSwing(from, db));

  const pathAt = (s: number) => {
    const alt = Math.exp(lerp(Math.log(altA), Math.log(altB), ease(s)));
    // A glide slope: the ground still to cover shrinks with the altitude, so
    // the gaze toward the site holds a steady angle instead of whipping round.
    const remaining = clamp((alt - altB) / Math.max(altA - altB, 1e-9), 0, 1);
    const dir = slerp(db, da, remaining);
    const ground = groundAt(dir);
    const radius = Math.max(1 + alt, 1 + ground + (alt - Math.max(altB, 0)) * 0.02 + 6e-6);
    return { eye: scale(dir, radius), ground };
  };

  /** Eye position and the early view (start turned toward the site) at time s. */
  const sample = (s: number) => {
    const { eye: straight, ground } = pathAt(s);
    // A detour is for open space: close to the planet it folds away in step
    // with the altitude, or it would sweep the camera across the ground.
    const room = (length(straight) - 1) / Math.max(length(detour), 1e-9);
    const eye = add(straight, scale(detour, smoothstep(0, 1, room)));
    const site = scale(db, 1 + Math.max(ground, 0));
    return { eye, early: gaze(sub(site, eye), ease(s / swing)) };
  };

  const { eye, early } = sample(t);
  // Settle onto the arrival view. The turning direction is fixed once, from
  // where the camera is when settling begins: re-picking the shorter way every
  // frame flips it the moment the remaining turn passes 180°.
  const settle = ease((t - 0.5) / 0.5);
  let view = early;
  if (settle > 0) {
    const reference = sample(0.5).early;
    // The turn still to make, as one rotation; q and −q are the same view but
    // opposite ways round.
    let turn = quatMul(final, quatConj(reference));
    if (quatDot(turn, memo.turn ?? [0, 0, 0, 1]) < 0) turn = quatNeg(turn);
    memo.turn = turn;
    view = quatSlerp(early, quatMul(turn, reference), settle, false);
  }
  const { forward, up } = quatView(view);
  return { eye, forward, up, fov: lerp(from.fov, to.fov, ease(t)) };
}

/** How far the camera has to turn to face its landing site, as a share of a half-turn. */
export function landingSwing(from: Pose, site: Vec3) {
  const toward = normalize(sub(site, from.eye));
  return Math.acos(clamp(dot(from.forward, toward), -1, 1)) / Math.PI;
}

/** Screen-up of a camera at `from` once it has turned to look at the planet. */
export function approachUp(from: Pose): Vec3 {
  const start = quatFromView(from.forward, from.up);
  return quatView(quatMul(quatFromTo(from.forward, scale(from.eye, -1), from.up), start)).up;
}

/**
 * Take-off from the surface to an orbit pose, in a frame that does not spin
 * with the planet (origin at its centre, radius 1). The camera rises along
 * the local vertical, turns once to its orbit framing, and ends exactly on
 * `to` so the orbit rig can take over without a jump.
 */
export function ascentPose(from: Pose, to: Pose, t: number): Pose {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const e = ease(t);
  const ra = length(from.eye);
  const rb = length(to.eye);
  const alt = Math.exp(lerp(Math.log(Math.max(ra - 1, 1e-7)), Math.log(rb - 1), e));
  const dir = slerp(scale(from.eye, 1 / ra), scale(to.eye, 1 / rb), ease((t - 0.15) / 0.85));
  const view = quatView(
    quatSlerp(
      quatFromView(from.forward, from.up),
      quatFromView(to.forward, to.up),
      ease((t - 0.08) / 0.62),
    ),
  );
  return {
    eye: scale(dir, 1 + alt),
    forward: view.forward,
    up: view.up,
    fov: lerp(from.fov, to.fov, e),
  };
}
