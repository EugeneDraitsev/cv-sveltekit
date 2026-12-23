/**
 * The nebula each star system sits in. It only colours the sky (the gas itself
 * is one baked field, see shaders/sky.wgsl), and it draws from its own random
 * stream, so it never changes the worlds a seed makes.
 */
import { hexToRgb, srgbToLinear, type Rgb } from './color';
import { mulberry32, pick, range } from './rng';

export interface Nebula {
  /** Linear colours: broad gas, second gas, bright knots and filaments. */
  gas: [Rgb, Rgb, Rgb];
  /** Which part of the baked field this system looks at (radians). */
  turn: number;
  /** How much of the sky the gas fills, 0..1. */
  cover: number;
}

const PALETTES: readonly (readonly [number, number, number])[] = [
  [0xd23a78, 0x2a9fb8, 0xffd08a], // hydrogen rose, oxygen teal, gold
  [0x7a3cff, 0xff4f9a, 0x8fe8ff], // ultraviolet and pink
  [0x1f7bff, 0x19d3c5, 0xf4f0ff], // blue reflection nebula
  [0xff6a2b, 0x8a2be2, 0xffe08a], // ember and violet
  [0x18b57a, 0x2f6bff, 0xd6ff9e], // emerald
  [0xff3d5a, 0xffa23d, 0xfff0c4], // supernova remnant
  [0xc04bff, 0x20c8e8, 0xffb3e6], // orchid
  [0x2ee6a6, 0xa04bff, 0xe8fff4], // aurora
  [0xf0a030, 0x2098a8, 0xffe9b0], // amber and petrol
  [0x4a58ff, 0xff5fb8, 0xb8c8ff], // indigo and rose
];

const linear = (hex: number): Rgb => srgbToLinear(hexToRgb(hex));

const cache = new Map<number, Nebula>();

export function nebulaFor(seed: number): Nebula {
  let nebula = cache.get(seed);
  if (!nebula) {
    const rng = mulberry32(Math.imul(seed, 1597334677) ^ 0x5bd1e995);
    const [a, b, c] = pick(rng, PALETTES);
    nebula = {
      gas: [linear(a), linear(b), linear(c)],
      turn: range(rng, 0, Math.PI * 2),
      cover: range(rng, 0.35, 1),
    };
    cache.set(seed, nebula);
  }
  return nebula;
}
