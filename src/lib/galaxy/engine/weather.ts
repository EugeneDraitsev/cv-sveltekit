import type { BlockData } from '../gpu/blocks';
import { DRIFTS, type Drift } from '../world/biomes';
import { hexToRgb, srgbToLinear } from '../world/color';
import type { PlanetData } from '../world/system';
import type { PlanetBlock } from './blocks';
import {
  cross,
  damp,
  dot,
  length,
  normalize,
  perpendicular,
  smoothstep,
  sub,
  type Vec3,
} from './math';

/** Side of the box of particles that travels with the camera, in metres. */
const BOX: Record<Drift, number> = {
  snow: 26,
  rain: 22,
  embers: 34,
  spores: 22,
  dust: 26,
  petals: 30,
  fireflies: 34,
};
/** Above this height (metres) the air holds nothing worth drawing. */
const REACH = 900;

/**
 * What drifts through the air round the camera. The biome underfoot decides
 * the kind; crossing into another one, the old kind thins out before the new
 * one appears. Particles live in a box that wraps round the eye, so the eye's
 * travel is summed here, along axes that follow the curved ground.
 */
export class Weather {
  kind: Drift | null = null;
  amount = 0;
  private color: Vec3 = [1, 1, 1];
  private travelled: Vec3 = [0, 0, 0];
  /** How the eye moves along those axes, in metres a second. */
  private flow: Vec3 = [0, 0, 0];
  private last: Vec3 | null = null;
  private east: Vec3 = [1, 0, 0];
  private north: Vec3 = [0, 0, 1];
  private planet: PlanetData | null = null;

  /** `height` is the eye's height above the ground below it, in metres. */
  update(dt: number, planet: PlanetData, biome: number, eye: Vec3, height: number) {
    const up = normalize(eye);
    if (planet !== this.planet || !this.last) {
      this.planet = planet;
      this.kind = null;
      this.amount = 0;
      this.east = perpendicular(up);
    } else {
      // Carry the axes along with the curve of the ground.
      const east = this.east;
      const k = dot(east, up);
      this.east = normalize([east[0] - up[0] * k, east[1] - up[1] * k, east[2] - up[2] * k]);
    }
    this.north = cross(this.east, up);
    if (this.last) {
      const step = sub(eye, this.last);
      const box = this.kind ? BOX[this.kind] : 1;
      const axes = [this.east, up, this.north];
      axes.forEach((axis, i) => {
        const moved = dot(step, axis) * planet.meters;
        this.travelled[i] = (this.travelled[i] + moved) % box;
        if (dt > 0) this.flow[i] += (moved / dt - this.flow[i]) * damp(14, dt);
      });
    }
    this.last = eye;

    const drift = planet.biomes[biome]?.spec.drift;
    const wanted = drift && canDrift(drift[0], planet) ? drift : null;
    let target = 0;
    if (wanted && (this.kind === wanted[0] || this.amount < 0.02)) {
      if (this.kind !== wanted[0]) this.travelled = [0, 0, 0];
      this.kind = wanted[0];
      this.color = srgbToLinear(hexToRgb(wanted[2]));
      target = wanted[1] * (1 - smoothstep(REACH * 0.3, REACH, height));
    }
    this.amount += (target - this.amount) * damp(1.6, dt);
  }

  /** Nobody is on a planet: the next landing starts from clear air. */
  reset() {
    this.last = null;
    this.planet = null;
    this.amount = 0;
    this.kind = null;
    this.flow = [0, 0, 0];
  }

  write(data: BlockData<typeof PlanetBlock.fields>, daylight: number) {
    const kind = this.kind;
    const visible = kind && this.amount > 0.004 ? this.amount : 0;
    // Fireflies come out at dusk.
    const shown = kind === 'fireflies' ? visible * (1 - 0.92 * daylight) : visible;
    data
      .set('weather', kind ? DRIFTS.indexOf(kind) + 1 : 0, shown, kind ? BOX[kind] : 1, 0)
      .vec('weatherColor', this.color, 1)
      .vec('weatherEye', this.travelled, 0)
      .vec('weatherEast', this.east, 0)
      .vec('weatherNorth', this.north, 0)
      .vec('weatherFlow', this.flow, length(this.flow));
  }
}

/** Rain needs clouds to fall from, and nothing drifts without air. */
function canDrift(kind: Drift, planet: PlanetData) {
  if (planet.atmosphere.density < 0.1) return false;
  return kind !== 'rain' || planet.clouds > 0.25;
}
