import { gazeFrom, type Pose } from './camera';
import {
  add,
  ease,
  length,
  lerp,
  normalize,
  quatConj,
  quatDot,
  quatFromView,
  quatMul,
  quatNeg,
  quatSlerp,
  quatView,
  scale,
  slerp,
  smoothstep,
  sub,
  type Quat,
  type Vec3,
} from './math';

/**
 * A jump from one star to another, in galaxy space. The camera backs off the
 * first star, crosses the gap and closes in on the second: its distance to the
 * nearer star changes at an even rate on a log scale, which makes one unbroken
 * move out of a trip that spans four orders of magnitude.
 */
export function jumpPath(from: Pose, to: Pose, fromStar: Vec3, toStar: Vec3) {
  const gap = sub(toStar, fromStar);
  const across = normalize(gap);
  const half = length(gap) / 2;
  const offA = sub(from.eye, fromStar);
  const offB = sub(to.eye, toStar);
  // Between close neighbours the path would start beyond its own midpoint:
  // run it on shorter legs and blend in what is missing at either end.
  const ra = Math.min(Math.max(length(offA), 1e-9), half * 0.55);
  const rb = Math.min(Math.max(length(offB), 1e-9), half * 0.55);
  const legA = Math.log(half / ra);
  const legB = Math.log(half / rb);
  const total = legA + legB;
  const dirA = normalize(offA);
  const dirB = normalize(offB);
  const final = quatFromView(to.forward, to.up);

  const legs = (t: number): Vec3 => {
    const q = ease(t) * total;
    if (q < legA) {
      const dir = slerp(dirA, across, ease(q / legA));
      return add(fromStar, scale(dir, ra * Math.exp(q)));
    }
    const dir = slerp(scale(across, -1), dirB, ease((q - legA) / legB));
    return add(toStar, scale(dir, rb * Math.exp(total - q)));
  };

  const missingA = sub(from.eye, legs(0));
  const missingB = sub(to.eye, legs(1));
  const eyeAt = (t: number): Vec3 =>
    add(
      legs(t),
      add(scale(missingA, 1 - ease(t / 0.55)), scale(missingB, ease((t - 0.45) / 0.55))),
    );

  /** The starting view, turned toward the destination star. */
  const gaze = gazeFrom(from, sub(toStar, from.eye));
  const early = (t: number, eye: Vec3) => gaze(sub(toStar, eye), ease(t / 0.5));
  // The way round to the final view is chosen once for the whole jump.
  const reference = early(0.6, eyeAt(0.6));
  let turn: Quat = quatMul(final, quatConj(reference));
  if (quatDot(turn, [0, 0, 0, 1]) < 0) turn = quatNeg(turn);
  const target = quatMul(turn, reference);

  return {
    /** Share of the flight (0..1) at which the camera is midway between the stars. */
    middle: solve((t) => ease(t) * total, legA),
    pose(t: number): Pose {
      if (t <= 0) return from;
      if (t >= 1) return to;
      const eye = eyeAt(t);
      const settle = ease((t - 0.6) / 0.4);
      let view = early(t, eye);
      if (settle > 0) view = quatSlerp(view, target, settle, false);
      const { forward, up } = quatView(view);
      // The lens widens in mid-flight: the sky rushes past at the edges.
      const rush = smoothstep(0.1, 0.45, t) * (1 - smoothstep(0.55, 0.9, t));
      return { eye, forward, up, fov: lerp(from.fov, to.fov, ease(t)) + 26 * rush };
    },
  };
}

/** The t in 0..1 where an increasing function reaches `value`. */
function solve(f: (t: number) => number, value: number) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < value) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
