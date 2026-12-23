/**
 * The nebula a star system sits in, for the few that do. Clouds only glow
 * where something lights them: hot young stars set hydrogen alight or shine
 * off dust, a dying star sheds a shell, a supernova leaves its wreck behind.
 * It only colours the sky (the gas itself is one baked field, see
 * shaders/sky.wgsl), and it draws from its own random stream, so it never
 * changes the worlds a seed makes.
 */
import { hexToRgb, srgbToLinear, type Rgb } from './color';
import { chance, mulberry32, pick, range, type Rng } from './rng';
import type { StarType } from './system';

export type NebulaKind = 'emission' | 'reflection' | 'planetary' | 'remnant';

export interface Nebula {
  kind: NebulaKind;
  label: string;
  /** Linear colours: broad gas, second gas, bright knots and filaments. */
  gas: [Rgb, Rgb, Rgb];
  /** Which part of the baked field this system looks at (radians). */
  turn: number;
  /** How much of the sky the gas fills, 0..1. */
  cover: number;
  /** Brightness next to the brightest kind, 0..1. */
  strength: number;
}

type Palette = readonly [number, number, number];

const KINDS: Record<
  NebulaKind,
  { label: string; palettes: readonly Palette[]; cover: [number, number]; strength: number }
> = {
  // Hydrogen rose, oxygen teal, a little gold from sulphur.
  emission: {
    label: 'Emission nebula',
    palettes: [
      [0xd23a5c, 0x2a8fa8, 0xffd0a0],
      [0xc8324a, 0x7a3a90, 0xffc0c8],
      [0xb8483a, 0x2a9f98, 0xffdca0],
    ],
    cover: [0.6, 1],
    strength: 1,
  },
  // Dust that scatters the blue of the star beside it.
  reflection: {
    label: 'Reflection nebula',
    palettes: [
      [0x2f6fe0, 0x5a8fd8, 0xe4eeff],
      [0x3a5ad0, 0x7aa0e8, 0xd8e4ff],
    ],
    cover: [0.35, 0.7],
    strength: 0.7,
  },
  planetary: {
    label: 'Planetary nebula',
    palettes: [
      [0x1fa890, 0xd04838, 0xd8fff0],
      [0x2a90c0, 0xc05a30, 0xe0f8ff],
    ],
    cover: [0.4, 0.7],
    strength: 0.8,
  },
  remnant: {
    label: 'Supernova remnant',
    palettes: [
      [0xd8482a, 0x3a62d0, 0xffe0b0],
      [0xc83a50, 0x2aa0b0, 0xfff0d0],
    ],
    cover: [0.5, 0.9],
    strength: 0.9,
  },
};

/** What each type of star is likely to be surrounded by. */
function kindFor(rng: Rng, type: StarType): NebulaKind | null {
  const roll = rng();
  switch (type) {
    case 'O':
      return 'emission';
    case 'B':
      return roll < 0.5 ? 'emission' : roll < 0.85 ? 'reflection' : null;
    case 'A':
      return roll < 0.2 ? 'reflection' : null;
    case 'dwarf':
      return roll < 0.45 ? 'planetary' : null;
    case 'pulsar':
      return roll < 0.7 ? 'remnant' : null;
    default:
      return null;
  }
}

const linear = (hex: number): Rgb => srgbToLinear(hexToRgb(hex));

export function nebulaFor(seed: number, type: StarType): Nebula | null {
  const rng = mulberry32(Math.imul(seed, 1597334677) ^ 0x5bd1e995);
  const kind = kindFor(rng, type);
  if (!kind) return null;
  const { label, palettes, cover, strength } = KINDS[kind];
  const [a, b, c] = pick(rng, palettes);
  const swap = chance(rng, 0.3);
  return {
    kind,
    label,
    gas: [linear(swap ? b : a), linear(swap ? a : b), linear(c)],
    turn: range(rng, 0, Math.PI * 2),
    cover: range(rng, ...cover),
    strength,
  };
}
