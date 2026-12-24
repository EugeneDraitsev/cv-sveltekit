import { describe, expect, it } from 'vitest';
import { TimeLapse, paceOf } from './timelapse';
import type { Vec3 } from './math';

const UP: Vec3 = [0, 1, 0];

/** Watch a planet whose day lasts `day` seconds, sampled at 60 fps. */
function watch(day: number, seconds: number, on: (at: number) => boolean = () => true) {
  const lapse = new TimeLapse();
  let time = 0;
  const frames: { at: number; angle: number; rate: number }[] = [];
  for (let i = 0; i < seconds * 60; i++) {
    time += lapse.rate / 60;
    const angle = (time / day) * Math.PI * 2;
    lapse.update(1 / 60, on(i / 60), time, [[Math.cos(angle), Math.sin(angle), 0]], UP);
    frames.push({ at: i / 60, angle, rate: lapse.rate });
  }
  return frames;
}

/** Seconds spent with the sun within `degrees` of the horizon, first dusk only. */
function duskSeconds(frames: ReturnType<typeof watch>) {
  return frames.filter((f) => Math.abs(f.angle - Math.PI) < 0.21).length / 60;
}

describe('time-lapse', () => {
  it('gives dusk time to happen, on slow and fast planets alike', () => {
    for (const day of [90, 170, 420]) {
      const frames = watch(day, 60);
      expect(duskSeconds(frames)).toBeGreaterThan(2.5);
      expect(duskSeconds(frames)).toBeLessThan(5);
      // A whole day is over in about a quarter of a minute.
      expect(frames.findIndex((f) => f.angle > Math.PI * 2) / 60).toBeLessThan(20);
      expect(frames.at(-1)!.angle).toBeGreaterThan(Math.PI * 2);
    }
  });

  it('never jumps: the pace changes a little every frame', () => {
    const frames = watch(170, 60, (t) => t > 2 && t < 40);
    const top = Math.max(...frames.map((f) => f.rate));
    for (let i = 1; i < frames.length; i++) {
      const [a, b] = [frames[i - 1].rate, frames[i].rate];
      expect(Math.abs(b - a)).toBeLessThan(top * 0.06);
    }
    expect(frames[60].rate).toBe(1);
    expect(frames.at(-1)!.rate).toBe(1);
  });

  it('is slowest around the horizon', () => {
    expect(paceOf(0)).toBeLessThan(paceOf(0.2));
    expect(paceOf(0.2)).toBeLessThan(paceOf(0.9));
    expect(paceOf(-0.04)).toBeLessThan(paceOf(0.9) / 3);
  });
});
