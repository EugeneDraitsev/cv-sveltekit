import { clamp, damp, dot, length, smoothstep, sub, type Vec3 } from './math';

/** How fast the sun crosses the sky (radians a second): by day and night… */
const CRUISE = 0.72;
/** …and while it rises or sets, where the light changes most. */
const TWILIGHT = 0.11;
/** Seconds of the system for each second watched, at the very most. */
const FASTEST = 90;

/**
 * The pace of the time-lapse. A day has the same length to watch on every
 * planet, however fast it spins, and the clock slows down for sunrise and
 * sunset: at one even pace dusk would be over within a few frames. The pace
 * follows the height of the sun without a lag, or dusk would be over before
 * the clock had slowed down; only switching on and off eases in and out.
 */
export class TimeLapse {
  /** Seconds of the system per second of the visitor. */
  rate = 1;
  private last: { time: number; sun: Vec3 } | null = null;
  /** Sweep of the sun in radians per second of the system. */
  private sweep = 0;
  /** From 0 (off) to 1 (on). */
  private blend = 0;

  /** `suns` (one or two) and `up` are unit vectors in the planet's own frame. */
  update(dt: number, on: boolean, time: number, suns: Vec3[], up: Vec3) {
    const [sun] = suns;
    if (this.last && time > this.last.time) {
      const moved = length(sub(sun, this.last.sun)) / (time - this.last.time);
      this.sweep = this.sweep ? this.sweep + (moved - this.sweep) * damp(4, dt) : moved;
    }
    this.last = { time, sun: [...sun] };
    this.blend += ((on && this.sweep > 0 ? 1 : 0) - this.blend) * damp(3, dt);
    if (!on && this.blend < 0.002) this.blend = 0;
    if (!this.blend) {
      this.rate = 1;
      return;
    }
    const pace = Math.min(...suns.map((each) => paceOf(dot(each, up))));
    this.rate = 1 + (clamp(pace / this.sweep, 1, FASTEST) - 1) * this.blend;
  }

  reset() {
    this.rate = 1;
    this.last = null;
    this.sweep = 0;
    this.blend = 0;
  }
}

/** Radians a second for a sun at this height (the sine of its elevation). */
export function paceOf(height: number) {
  // Dusk lasts longer below the horizon than above it.
  const twilight = 1 - smoothstep(0.1, 0.34, Math.abs(height + 0.07));
  return CRUISE + (TWILIGHT - CRUISE) * twilight;
}
