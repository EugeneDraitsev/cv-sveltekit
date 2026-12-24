import {
  add,
  angleDelta,
  basisFromForward,
  clamp,
  cross,
  damp,
  direction,
  dot,
  ease,
  length,
  lerp,
  normalize,
  quatConj,
  quatDot,
  quatFromTo,
  quatFromView,
  quatMul,
  quatNeg,
  quatSlerp,
  quatView,
  scale,
  slerp,
  sub,
  type Basis,
  type Quat,
  type Vec3,
} from './math';

/** A camera pose in one coordinate frame. */
export interface Pose {
  eye: Vec3;
  forward: Vec3;
  up: Vec3;
  fov: number;
}

export function poseBasis(pose: Pose): Basis {
  const forward = normalize(pose.forward);
  const right = normalize(cross(forward, pose.up));
  return { forward, right, up: cross(right, forward) };
}

/** The pose an orbit rig with these parameters looks from. */
export function orbitPose(
  target: Vec3,
  yaw: number,
  pitch: number,
  distance: number,
  roll: number,
  fov: number,
): Pose {
  const back = direction(yaw, pitch);
  const basis = basisFromForward(scale(back, -1), [0, 1, 0], roll);
  return {
    eye: add(target, scale(back, distance)),
    forward: basis.forward,
    up: basis.up,
    fov,
  };
}

/**
 * Perspective draws the near half of a tilted disk larger, so a view aimed at
 * its centre leaves it sitting low (and to one side) in the frame. Slide the
 * camera parallel to the screen until the projected rim of the disk
 * (`radius` around `centre`, level with it) is centred: `wx` and `wy` of the
 * way across and up. The view still turns around the disk's centre.
 */
export function centreDisk(
  pose: Pose,
  centre: Vec3,
  radius: number,
  aspect: number,
  wx = 1,
  wy = wx,
): Pose {
  if (wx <= 0 && wy <= 0) return pose;
  const b = poseBasis(pose);
  const tanHalf = Math.tan((pose.fov * Math.PI) / 360);
  let eye = pose.eye;
  // The rim points sit at different depths: a second pass settles the shift.
  // Both passes find the full shift; the weights scale the result once.
  for (let pass = 0; pass < 2; pass++) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const rim: Vec3 = [Math.cos(a) * radius, 0, Math.sin(a) * radius];
      const rel = sub(add(centre, rim), eye);
      const z = dot(rel, b.forward);
      // Part of the rim is beside or behind the camera: nothing to centre.
      if (z < radius * 0.25) return pose;
      x0 = Math.min(x0, dot(rel, b.right) / (z * tanHalf * aspect));
      x1 = Math.max(x1, dot(rel, b.right) / (z * tanHalf * aspect));
      y0 = Math.min(y0, dot(rel, b.up) / (z * tanHalf));
      y1 = Math.max(y1, dot(rel, b.up) / (z * tanHalf));
    }
    const depth = dot(sub(centre, eye), b.forward);
    const dx = ((x0 + x1) / 2) * depth * tanHalf * aspect;
    const dy = ((y0 + y1) / 2) * depth * tanHalf;
    eye = add(eye, add(scale(b.right, dx), scale(b.up, dy)));
  }
  const shift = sub(eye, pose.eye);
  const across = scale(b.right, dot(shift, b.right) * wx);
  const up = scale(b.up, dot(shift, b.up) * wy);
  return { ...pose, eye: add(pose.eye, add(across, up)) };
}

/** An orbit rig around a target: drag to rotate, wheel / pinch to zoom. */
export class OrbitRig {
  target: Vec3 = [0, 0, 0];
  yaw = 0.55;
  pitch = 0.5;
  distance = 30;
  roll = 0;
  fov = 38;
  want = { target: [0, 0, 0] as Vec3, yaw: 0.55, pitch: 0.5, distance: 30, roll: 0, fov: 38 };
  minDistance = 1;
  maxDistance = 100;
  /** Follow a moving point (e.g. an orbiting planet). */
  follow: (() => Vec3) | null = null;
  /**
   * Frame a disk around the target by its outline rather than its centre
   * (see centreDisk); fades out as the camera closes in on it.
   */
  disk: { radius: number; aspect: number } | null = null;
  /**
   * Added to pitch and roll when the pose is built, never to the rig's own
   * state, so drags and flights are unaffected: the galaxy view's idle float.
   */
  drift = { pitch: 0, roll: 0 };

  set(values: Partial<OrbitRig['want']>, snap = false) {
    Object.assign(this.want, values);
    // Drags wind the yaw up without limit: turn back the short way round.
    if (!snap && values.yaw !== undefined) {
      this.want.yaw = this.yaw + angleDelta(this.yaw, values.yaw);
    }
    if (values.target) this.want.target = [...values.target];
    if (snap) {
      this.target = [...this.want.target];
      this.yaw = this.want.yaw;
      this.pitch = this.want.pitch;
      this.distance = this.want.distance;
      this.roll = this.want.roll;
      this.fov = this.want.fov;
    }
  }

  drag(dx: number, dy: number) {
    this.want.yaw -= dx * 0.005;
    this.want.pitch = clamp(this.want.pitch + dy * 0.005, -1.45, 1.45);
  }

  zoom(factor: number) {
    this.want.distance = clamp(this.want.distance * factor, this.minDistance, this.maxDistance);
  }

  update(dt: number) {
    const k = dt <= 0 ? 1 : damp(7, dt);
    if (this.follow) {
      // Ride along with the body rigidly: only a leftover offset is damped, so
      // a planet never drifts ahead of its own orbit view.
      const at = this.follow();
      for (let i = 0; i < 3; i++) this.target[i] += at[i] - this.want.target[i];
      this.want.target = [...at];
    }
    this.yaw += (this.want.yaw - this.yaw) * k;
    this.pitch += (this.want.pitch - this.pitch) * k;
    this.distance = Math.exp(
      Math.log(this.distance) + (Math.log(this.want.distance) - Math.log(this.distance)) * k,
    );
    this.roll += (this.want.roll - this.roll) * k;
    this.fov += (this.want.fov - this.fov) * k;
    const kt = this.follow ? damp(12, dt) : k;
    for (let i = 0; i < 3; i++) this.target[i] += (this.want.target[i] - this.target[i]) * kt;
  }

  moving() {
    return (
      Math.abs(this.want.yaw - this.yaw) > 1e-4 ||
      Math.abs(this.want.pitch - this.pitch) > 1e-4 ||
      Math.abs(Math.log(this.want.distance / this.distance)) > 1e-4
    );
  }

  /** The pose shown; `withDrift: false` gives the rig's own, without the idle float. */
  pose(withDrift = true): Pose {
    const drift = withDrift ? this.drift : { pitch: 0, roll: 0 };
    const pose = orbitPose(
      this.target,
      this.yaw,
      this.pitch + drift.pitch,
      this.distance,
      this.roll + drift.roll,
      this.fov,
    );
    if (!this.disk) return pose;
    const { radius, aspect } = this.disk;
    const weight = clamp((this.distance / radius - 1.4) / 0.8, 0, 1);
    // The far side of a galaxy's disk fades out well inside its rim: centring
    // the full outline lifts the visible glow too high (measured on renders).
    return centreDisk(pose, this.target, radius, aspect, weight, weight * 0.6);
  }

  /** Adopt an arbitrary pose (e.g. the end of a flight) as orbit parameters. */
  adopt(pose: Pose, target: Vec3) {
    const offset = sub(pose.eye, target);
    const distance = length(offset);
    const back = normalize(offset);
    this.set(
      {
        target,
        distance,
        yaw: Math.atan2(back[0], back[2]),
        pitch: Math.asin(clamp(back[1], -1, 1)),
        roll: 0,
        fov: pose.fov,
      },
      true,
    );
  }
}

/** Something a flight must not pass through. */
export interface Body {
  position: Vec3;
  radius: number;
}

/** A flight that would pass closer than this (in radii) goes round, this wide. */
const TOO_CLOSE = 1.9;
const FLIGHT_CLEARANCE = 2.7;

/** Sideways offset of a flight at time t (0..1). */
export type Detour = (t: number) => Vec3;

export const noDetour: Detour = () => [0, 0, 0];

/**
 * Plan a way round everything a flight would pass through. `samples` follow
 * the direct path at even times, each with the bodies where they will be by
 * then. The whole plan is made before take-off, so the detour is one smooth
 * curve in time: deciding frame by frame which side to pass on makes the
 * camera jump whenever the path crosses right behind a body's centre.
 */
export function planDetour(
  samples: readonly {
    eye: Vec3;
    bodies: readonly Body[];
    /** Height above the ground ahead: a detour must be over before it is needed. */
    room?: number;
  }[],
): Detour {
  const bumps: { at: number; before: number; after: number; push: Vec3 }[] = [];
  const last = samples.length - 1;
  const detour: Detour = (t) => {
    let out: Vec3 = [0, 0, 0];
    for (const { at, before, after, push } of bumps) {
      const x = t < at ? (at - t) / before : (t - at) / after;
      if (x < 1) out = add(out, scale(push, (1 - x * x) ** 3));
    }
    return out;
  };
  // A second pass catches a moon the first detour ran into.
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < (samples[0]?.bodies.length ?? 0); j++) {
      const relative = (i: number) =>
        sub(add(samples[i].eye, detour(i / last)), samples[i].bodies[j].position);
      const safe = samples[0].bodies[j].radius * FLIGHT_CLEARANCE;
      // Look between the samples as well: far out, a fast flight can have a
      // whole planet between two of them.
      let nearest = 0;
      let miss = Infinity;
      let here: Vec3 = [0, 0, 0];
      let step: Vec3 = [0, 0, 0];
      let a = relative(0);
      for (let i = 0; i < last; i++) {
        const b = relative(i + 1);
        const move = sub(b, a);
        const u = clamp(-dot(a, move) / Math.max(dot(move, move), 1e-30), 0, 1);
        const at = add(a, scale(move, u));
        const d = length(at);
        if (d < miss) {
          miss = d;
          nearest = i + u;
          here = at;
          step = move;
        }
        a = b;
      }
      // Whatever is close at either end belongs to the poses themselves.
      if (miss >= (safe * TOO_CLOSE) / FLIGHT_CLEARANCE || nearest < 2 || nearest > last - 2)
        continue;
      const along = normalize(step);
      const side = sub(here, scale(along, dot(here, along)));
      // Dead ahead there is no side to prefer: go over the top.
      const over = cross(cross(along, [0, 1, 0]), along);
      const lean = normalize(
        add(side, scale(length(over) > 1e-3 ? normalize(over) : [1, 0, 0], safe * 0.08)),
      );
      // Swing wide for as long as the body is anywhere near.
      let first = Math.floor(nearest);
      let end = Math.ceil(nearest);
      while (first > 0 && length(relative(first)) < safe * 4) first--;
      while (end < last && length(relative(end)) < safe * 4) end++;
      const at = nearest / last;
      const push = safe * 1.02 - miss;
      let landed = end;
      while (landed < last && (samples[landed].room ?? Infinity) > push * 2) landed++;
      const time = Math.max(0.05, landed / last - at);
      bumps.push({
        at,
        before: Math.min(at, clamp(at - first / last, 0.16, 0.4)),
        after: Math.min(1 - at, time, clamp(end / last - at, 0.16, 0.4)),
        push: scale(lean, push),
      });
    }
  }
  return detour;
}

/** Keep a free orbit camera outside every body (padded), easing off smoothly. */
export function stayOutside(eye: Vec3, bodies: readonly Body[], padding = 1.7): Vec3 {
  let out = eye;
  for (const body of bodies) {
    const safe = body.radius * padding;
    const rel = sub(out, body.position);
    const d = length(rel);
    if (d >= safe * 1.4 || d < 1e-9) continue;
    // From the centre out to 1.4·safe the distance maps smoothly to safe..1.4·safe.
    const x = d / (safe * 1.4);
    const mapped = safe * (1 + 0.4 * x * x * x);
    out = add(body.position, scale(rel, Math.max(mapped, d) / d));
  }
  return out;
}

/**
 * A reversible flight between two poses around a focus point. The eye moves
 * on a logarithmic radial path (so huge changes of scale feel uniform), the
 * gaze settles on the destination early, and nothing ever cuts.
 */
export function flightPose(
  from: Pose,
  to: Pose,
  focusFrom: Vec3,
  focusTo: Vec3,
  t: number,
  settle = 0.42,
  /** When (0..1) the focus starts and finishes moving from focusFrom to focusTo. */
  focusSpan: [number, number] = [0, 0.7],
  /** Added to the path at time t to go round whatever is in the way. */
  detour: Vec3 = [0, 0, 0],
): Pose {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const e = ease(t);
  const a = sub(from.eye, focusFrom);
  const b = sub(to.eye, focusTo);
  const ra = Math.max(length(a), 1e-9);
  const rb = Math.max(length(b), 1e-9);
  const k = ease((t - focusSpan[0]) / (focusSpan[1] - focusSpan[0]));
  const focus: Vec3 = [
    lerp(focusFrom[0], focusTo[0], k),
    lerp(focusFrom[1], focusTo[1], k),
    lerp(focusFrom[2], focusTo[2], k),
  ];
  const dir = slerp(scale(a, 1 / ra), scale(b, 1 / rb), e);
  const radius = Math.exp(lerp(Math.log(ra), Math.log(rb), e));
  const eye = add(add(focus, scale(dir, radius)), detour);
  // The gaze turns toward the destination early, then eases into the final
  // framing, so the target never drifts out of view during the flight.
  const aim = normalize(sub(focus, eye));
  const toward = slerp(normalize(from.forward), aim, ease(t / settle));
  const forward = normalize(slerp(toward, normalize(to.forward), ease((t - 0.45) / 0.55)));
  const up = normalize(slerp(normalize(from.up), normalize(to.up), e));
  // Re-orthogonalise up against the blended forward.
  const right = normalize(cross(forward, up));
  return { eye, forward, up: cross(right, forward), fov: lerp(from.fov, to.fov, e) };
}

/**
 * Turns a camera from its starting view toward something that keeps moving.
 * `first` is where that lies when the turn begins: the way round is chosen
 * there, once. Picking the shorter way every frame would flip it whenever the
 * target passes straight behind the camera.
 */
export function gazeFrom(from: Pose, first: Vec3) {
  const start = quatFromView(from.forward, from.up);
  const turn = quatFromTo(from.forward, first, from.up);
  const held = quatMul(turn, start);
  const heldForward = quatView(held).forward;
  /** The view after a share `weight` of the turn toward `dir`. */
  return (dir: Vec3, weight: number): Quat => {
    // Carried along with the target without any roll of its own.
    const look = quatMul(quatFromTo(heldForward, dir, from.up), held);
    let whole = quatMul(look, quatConj(start));
    if (quatDot(whole, turn) < 0) whole = quatNeg(whole);
    return quatSlerp(start, quatMul(whole, start), weight, false);
  };
}

/** Pose looking from `eye` at `target` with a preferred world up. */
export function lookAt(eye: Vec3, target: Vec3, up: Vec3, fov: number): Pose {
  const forward = normalize(sub(target, eye));
  const b = basisFromForward(forward, up);
  return { eye, forward: b.forward, up: b.up, fov };
}

export const distanceTo = (a: Vec3, b: Vec3) => length(sub(a, b));
export { dot };
