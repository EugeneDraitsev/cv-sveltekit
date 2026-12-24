// Planet terrain, climate and biomes. Requires common.wgsl, noise.wgsl and a
// `planetTex` data texture (one row per body, see world/pack.ts). Every
// function here has a CPU twin in world/terrain.ts; keep them in lock-step.

struct Planet {
  offset: vec3f,
  continentFreq: f32,
  seaThreshold: f32,
  relief: f32,
  biomeCount: i32,
  giant: f32,
  water: f32,
  turbulence: f32,
}

struct Biome {
  climate: vec2f,
  amp: f32,
  freq: f32,
  style: i32,
  material: i32,
  snowBelow: f32,
  grass: f32,
}

// Each biome occupies BIOME_STRIDE texels starting at texel 16 (see pack.ts).
const BIOME_STRIDE: i32 = 16;

fn biomeTexel(row: i32, biome: i32, slot: i32) -> vec4f {
  return textureLoad(planetTex, vec2i(16 + biome * BIOME_STRIDE + slot, row), 0);
}

fn planetTexel(row: i32, i: i32) -> vec4f {
  return textureLoad(planetTex, vec2i(i, row), 0);
}

fn loadPlanet(row: i32) -> Planet {
  let a: vec4f = planetTexel(row, 0);
  let b: vec4f = planetTexel(row, 1);
  let c: vec4f = planetTexel(row, 2);
  var p: Planet;
  p.offset = a.xyz;
  p.continentFreq = a.w;
  p.seaThreshold = b.x;
  p.relief = b.y;
  p.biomeCount = i32(b.z);
  p.giant = b.w;
  p.water = c.x;
  p.turbulence = c.w;
  return p;
}

fn loadBiome(row: i32, index: i32) -> Biome {
  let a: vec4f = biomeTexel(row, index, 0);
  let b: vec4f = biomeTexel(row, index, 1);
  var bio: Biome;
  bio.climate = a.xy;
  bio.amp = a.z;
  bio.freq = a.w;
  bio.style = i32(b.x);
  bio.material = i32(b.y);
  bio.snowBelow = b.z;
  bio.grass = b.w;
  return bio;
}

// Relative climate in 0..1: x = temperature (cold poles), y = moisture.
fn planetClimate(n: vec3f, planet: Planet) -> vec2f {
  let q: vec3f = n * 1.7 + planet.offset * 0.37 + vec3f(11.3, 0.0, 0.0);
  var drift: vec2f = vec2f(0.0);
  for (var i: i32 = 0; i < 2; i = i + 1) {
    drift[i] = fbm(select(q, q * 1.3 + vec3f(31.7, 5.1, 2.3), i == 1), 3);
  }
  let t: f32 = 0.5 + drift.x * 0.8 + (0.35 - pow(abs(n.y), 1.5)) * 0.75;
  let m: f32 = 0.5 + drift.y;
  return clamp(vec2f(t, m), vec2f(0.0), vec2f(1.0));
}

const BIOME_SHARPNESS: f32 = 60.0;

// Squared distance in climate to the closest biome.
fn nearestBiome(row: i32, planet: Planet, climate: vec2f) -> f32 {
  var nearest: f32 = 9.0;
  for (var i: i32 = 0; i < 8; i = i + 1) {
    if (i >= planet.biomeCount) {
      break;
    }
    let d: vec2f = climate - biomeTexel(row, i, 0).xy;
    nearest = min(nearest, dot(d, d));
  }
  return nearest;
}

// How much a biome counts, next to the closest one, which weighs 1. Measured
// on its own the weight vanishes in climates far from every biome.
fn biomeWeight(climate: vec2f, center: vec2f, nearest: f32) -> f32 {
  let d: vec2f = climate - center;
  return exp((nearest - dot(d, d)) * BIOME_SHARPNESS);
}

// The two strongest biomes: x, y = indices, z = weight of x in the blend.
fn topBiomes(row: i32, planet: Planet, climate: vec2f) -> vec3f {
  let nearest: f32 = nearestBiome(row, planet, climate);
  var best: f32 = -1.0;
  var second: f32 = -1.0;
  var bi: i32 = 0;
  var si: i32 = 0;
  for (var i: i32 = 0; i < 8; i = i + 1) {
    if (i >= planet.biomeCount) {
      break;
    }
    let w: f32 = biomeWeight(climate, biomeTexel(row, i, 0).xy, nearest);
    if (w > best) {
      second = best;
      si = bi;
      best = w;
      bi = i;
    } else if (w > second) {
      second = w;
      si = i;
    }
  }
  return vec3f(f32(bi), f32(si), best / (best + max(second, 0.0)));
}

// 0 on the border between two cells, 1 well inside one. What a cell carries
// must end there, or it is cut off in a sheer wall where the next cell begins.
fn inCell(cell: vec3f) -> f32 {
  return smoothstep(0.0, 0.25, cell.y);
}

// How far a point lies from the middle of a hot spring, in its radii, from
// the nearest cell and a little noise for the edge.
fn poolEdge(cell: vec3f, grain: f32) -> f32 {
  return mix(2.0, (cell.x + grain * 0.05) / (0.24 + cell.z * 0.22), inCell(cell));
}

// Distance from the middle of the nearest hot spring, in its radii.
fn poolRadius(p: vec3f) -> f32 {
  return poolEdge(cellularEdge(p * 2.6), gnoise(p * 6.0));
}

// One relief style, roughly 0..1 (craters and canyons dip below zero).
//
// Drivers paste a function in at every place that calls it, so sixteen styles
// each calling their own noise made shaders that took seconds to compile. The
// styles are mixed from the same few ingredients instead: gather those first,
// with one call each, then combine.
fn reliefShape(style: i32, n: vec3f, freq: f32, offset: vec3f, octaves: i32) -> f32 {
  let p: vec3f = n * (70.0 * freq) + offset;
  let few: i32 = min(octaves, 6) - 2;
  // Sums of octaves: x = broad form, y = fine grain, z = warp.
  var scales: vec3f = vec3f(0.6, 1.0, 1.0);
  var counts: vec3i = vec3i(octaves - 2, 0, 0);
  // Single octaves of noise (0 = unused), and their shifts.
  var taps: vec3f = vec3f(0.0);
  var shifts: vec3f = vec3f(0.0);
  // Cells (0 = unused).
  var cells: vec2f = vec2f(0.0);
  if (style == 1) {
    scales.x = 1.0;
    counts.x = octaves;
  } else if (style == 2) {
    counts.x = 0;
    taps = vec3f(0.5);
    shifts = vec3f(0.0, 5.2, 9.7);
  } else if (style == 3) {
    scales = vec3f(1.0, 2.0, 0.35);
    counts = vec3i(0, octaves - 3, 3);
    taps.x = 0.21;
  } else if (style == 4) {
    scales = vec3f(0.7, 3.0, 1.0);
    counts = vec3i(octaves - 1, 3, 0);
  } else if (style == 5) {
    scales = vec3f(0.5, 2.5, 0.2);
    counts = vec3i(4, octaves - 3, 2);
    taps.x = 0.45;
  } else if (style == 6) {
    cells = vec2f(0.35, 0.35 * 2.6);
  } else if (style == 7) {
    scales.x = 0.5;
    cells.x = 1.8;
  } else if (style == 8) {
    scales.x = 1.1;
    counts.x = octaves - 1;
    cells.x = 0.3;
  } else if (style == 9) {
    scales.x = 0.5;
    taps.x = 1.7;
  } else if (style == 10) {
    scales.y = 4.0;
    counts.y = octaves - 3;
    taps = vec3f(1.6, 12.0, 0.0);
    cells.x = 2.8;
  } else if (style == 11) {
    scales = vec3f(0.8, 3.0, 1.0);
    counts = vec3i(few, 3, 0);
  } else if (style == 12) {
    scales = vec3f(0.5, 3.0, 1.0);
    counts.y = octaves - 3;
    cells.x = 1.5;
  } else if (style == 13) {
    scales = vec3f(0.6, 4.0, 0.4);
    counts = vec3i(octaves - 2, octaves - 3, 3);
    taps = vec3f(5.0, 0.8, 1.9);
  } else if (style == 14) {
    scales.x = 0.5;
    counts.x = few;
    taps.x = 6.0;
    cells.x = 2.6;
  } else if (style == 15) {
    scales.x = 0.4;
    counts.x = few;
  }
  var sums: vec3f = vec3f(0.0);
  for (var i: i32 = 0; i < 3; i = i + 1) {
    sums[i] = fbm(p * scales[i], counts[i]);
  }
  if (style == 5) {
    shifts.x = sums.z * 1.5;
  }
  var tap: vec3f = vec3f(0.0);
  for (var i: i32 = 0; i < 3; i = i + 1) {
    if (taps[i] > 0.0) {
      tap[i] = gnoise(p * taps[i] + vec3f(shifts[i]));
    }
  }
  var cell: vec3f = vec3f(0.0);
  var pits: f32 = 0.0;
  for (var i: i32 = 0; i < 2; i = i + 1) {
    if (cells[i] > 0.0) {
      let push: f32 = select(f32(i) * 17.0, tap.x * 0.3, style == 10);
      cell = cellularEdge(p * cells[i] + vec3f(push));
      let r: f32 = cell.x / (0.18 + cell.z * 0.3);
      if (style == 6 && r < 1.6) {
        let bowl: f32 = (r * r - 1.0) * 0.55;
        let lip: f32 = (r - 1.0) / 0.22;
        let rim: f32 = exp(-lip * lip) * 0.35;
        pits = pits + (min(bowl, 0.0) + rim) * select(1.0, 0.45, i == 1) * (1.0 - smoothstep(1.2, 1.6, r)) * step(0.35, cell.z) * inCell(cell);
      }
    }
  }

  if (style == 0) {
    return 0.25 + sums.x * 0.5;
  }
  if (style == 1) {
    return 0.5 + sums.x * 0.9;
  }
  if (style == 2) {
    let r: f32 = ridged(p * 0.8 + tap * 0.6, octaves);
    return pow(max(r, 0.0), 1.35) * 1.4;
  }
  if (style == 3) {
    let s: f32 = dot(p, normalize(vec3f(0.8, 0.15, 0.58))) * 5.2 + sums.z * 2.2;
    let x: f32 = fract(s);
    let dune: f32 = select(1.0 - (x - 0.72) / 0.28, x / 0.72, x < 0.72);
    let crest: f32 = pow(clamp(dune, 0.0, 1.0), 1.6);
    return crest * (0.55 + 0.45 * tap.x) + sums.y * 0.08 + 0.2;
  }
  if (style == 4) {
    let v: f32 = 0.5 + sums.x * 1.1;
    let steps: f32 = 4.0;
    let level: f32 = floor(v * steps);
    let edge: f32 = smoothstep(0.74, 1.0, fract(v * steps));
    return (level + edge) / steps + sums.y * 0.03;
  }
  if (style == 5) {
    let plateau: f32 = 0.75 + sums.x * 0.35;
    let carve: f32 = smoothstep(0.0, 0.16, abs(tap.x));
    // Rounded steps: a hard floor() makes walls the vertex grid cannot resolve.
    let shelf: f32 = carve * 5.0 + 0.5;
    let terraces: f32 = (floor(shelf) + smoothstep(0.72, 1.0, fract(shelf))) / 5.0;
    return plateau * mix(carve, terraces, 0.45) + sums.y * 0.05;
  }
  if (style == 6) {
    return 0.35 + sums.x * 0.4 + pits;
  }
  if (style == 7) {
    // Broad enough at the base for the patch grid to resolve from afar.
    let spire: f32 = pow(max(0.0, 1.0 - cell.x * 1.5), 2.2) * step(0.45, cell.z) * (0.8 + cell.z);
    return 0.25 + sums.x * 0.35 + spire * inCell(cell) * 1.5;
  }
  if (style == 8) {
    let cone: f32 = max(0.0, 1.0 - cell.x * 1.25) * (0.5 + cell.z);
    let caldera: f32 = (1.0 - smoothstep(0.05, 0.18, cell.x)) * 0.45 * cell.z;
    return 0.2 + (cone * cone * 1.6 - caldera) * inCell(cell) + sums.x * 0.35;
  }
  if (style == 10) {
    // Karst: steep-sided towers with rounded tops over a gentle valley floor.
    let r: f32 = (cell.x + tap.y * 0.05) / (0.3 + cell.z * 0.14);
    let tower: f32 = (1.0 - smoothstep(0.66, 1.0, r)) * (1.0 - 0.18 * r * r);
    let tall: f32 = 0.35 + 0.85 * fract(cell.z * 7.31);
    return 0.12 + sums.x * 0.28 + tower * inCell(cell) * tall + sums.y * 0.05;
  }
  if (style == 11) {
    // Terraces: soft hills cut into dozens of level steps along the contours.
    let v: f32 = (0.5 + sums.x) * 34.0;
    return (floor(v) + smoothstep(0.62, 1.0, fract(v))) / 34.0 + sums.y * 0.008;
  }
  if (style == 12) {
    // Plates: a crust broken into slabs that settled at different heights.
    let slab: f32 = floor(cell.z * 5.0) / 5.0;
    let inside: f32 = smoothstep(0.02, 0.15, cell.y);
    return 0.12 + sums.x * 0.3 + inside * (0.3 + slab * 0.7) + sums.y * 0.03;
  }
  if (style == 13) {
    // Fins: parallel walls of rock, in groups, with sandy lanes between them.
    let s: f32 = dot(p, normalize(vec3f(0.35, 0.2, 0.92))) * 3.6 + sums.z * 1.8;
    let d: f32 = abs(fract(s) - 0.5) * 2.0;
    let wall: f32 = 1.0 - smoothstep(0.24, 0.62, d + tap.x * 0.12);
    let grouped: f32 = smoothstep(-0.18, 0.22, tap.y);
    return 0.15 + sums.x * 0.3 + wall * grouped * (0.75 + 0.5 * tap.z) + sums.y * 0.04;
  }
  if (style == 14) {
    // Pools: round basins with low rims. The prismatic ground colours the
    // very same basins (see springRing in surface.wgsl).
    let r: f32 = poolEdge(cell, tap.x);
    let basin: f32 = 1.0 - smoothstep(0.62, 1.0, r);
    let lip: f32 = (r - 1.08) / 0.16;
    let rim: f32 = exp(-lip * lip);
    return 0.45 + sums.x * 0.6 - basin * 0.16 + rim * 0.07;
  }
  if (style == 15) {
    // Hopper crystals: stepped square pyramids, each cell its own height.
    let q: vec3f = p * 1.35;
    let corner: vec3f = floor(q);
    let inner: vec3f = abs(q - corner - vec3f(0.5)) * 2.0;
    let ring: f32 = max(inner.x, max(inner.y, inner.z)) * 7.0;
    let stepped: f32 = (floor(ring) + smoothstep(0.7, 1.0, fract(ring))) / 7.0;
    let tall: f32 = 0.25 + rand3(vec3i(corner)).x;
    return 0.15 + sums.x * 0.4 + (1.0 - min(stepped, 1.0)) * tall;
  }
  // 9: glacial plates with crevasses.
  let crack: f32 = 1.0 - smoothstep(0.0, 0.05, abs(tap.x));
  return 0.45 + sums.x * 0.5 - crack * 0.12;
}

// x = height above sea level in planet radii, yz = climate. `octaves` trades
// detail for speed.
fn terrainAt(row: i32, planet: Planet, n: vec3f, octaves: i32) -> vec3f {
  let giant: bool = planet.giant > 0.5;
  let p: vec3f = n * planet.continentFreq + planet.offset;
  // Continents and their coasts; on a giant, only faint swells.
  var forms: vec2f = vec2f(0.0);
  for (var i: i32 = 0; i < 2; i = i + 1) {
    var q: vec3f = p;
    var count: i32 = 5;
    if (giant) {
      q = n * 40.0 + planet.offset;
      count = select(4, 0, i == 1);
    } else if (i == 1) {
      q = p * 4.3 + vec3f(3.1, 7.7, 1.9);
      count = 3;
    }
    forms[i] = fbm(q, count);
  }
  if (giant) {
    return vec3f(0.0004 * forms.x, 0.5, 0.5);
  }
  let e: f32 = forms.x + forms.y * 0.18 - planet.seaThreshold;
  var h: f32 = select(e * planet.relief * 1.6, e * planet.relief * 0.55, e > 0.0);
  // Relief fades in over a broad coastal belt; a narrow ramp raised whole
  // mountain ranges as sheer walls along the shore.
  let land: f32 = smoothstep(-0.012, 0.22, e);
  let climate: vec2f = planetClimate(n, planet);
  let nearest: f32 = nearestBiome(row, planet, climate);
  var total: f32 = 0.0;
  var relief: f32 = 0.0;
  for (var i: i32 = 0; i < 8; i = i + 1) {
    if (i >= planet.biomeCount) {
      break;
    }
    let bio: Biome = loadBiome(row, i);
    // Biomes of little weight are left out, but must fade to nothing first: a
    // plain cut-off tore cliffs a kilometre high along their outer edge.
    let w: f32 = max(biomeWeight(climate, bio.climate, nearest) - 0.03, 0.0);
    total = total + w;
    if (w > 0.0) {
      relief = relief + w * reliefShape(bio.style, n, bio.freq, planet.offset + vec3f(f32(i) * 13.1), octaves) * bio.amp;
    }
  }
  h = h + relief / total * land;
  return vec3f(h, climate);
}
