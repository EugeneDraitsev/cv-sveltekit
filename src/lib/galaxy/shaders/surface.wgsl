// Surface materials shared by the orbital view and the terrain mesh, so a
// planet looks the same from 50 000 km and from 2 m. Requires common.wgsl,
// noise.wgsl, planet.wgsl and atmosphere.wgsl.

struct Material {
  albedo: vec3f,
  roughness: f32,
  emission: vec3f,
  snow: f32,
  foliage: vec3f,
  grass: f32,
}

fn biomeColor(row: i32, index: i32, slot: i32) -> vec3f {
  return biomeTexel(row, index, slot).rgb;
}

fn loadAir(row: i32) -> Air {
  let r: vec4f = planetTexel(row, 5);
  let h: vec4f = planetTexel(row, 6);
  var air: Air;
  air.rayleigh = r.rgb;
  air.density = r.w;
  air.hazeColor = h.rgb;
  air.haze = h.w;
  air.height = planetTexel(row, 7).w;
  return air;
}

// Mineral rings of a hot spring: deep blue in the middle, then turquoise,
// green, yellow, orange and rust. `r` as in poolRadius (planet.wgsl).
fn springRing(r: f32) -> vec3f {
  var c: vec3f = mix(vec3f(0.01, 0.06, 0.34), vec3f(0.02, 0.36, 0.52), smoothstep(0.1, 0.5, r));
  c = mix(c, vec3f(0.12, 0.55, 0.36), smoothstep(0.5, 0.66, r));
  c = mix(c, vec3f(0.86, 0.68, 0.12), smoothstep(0.66, 0.8, r));
  c = mix(c, vec3f(0.85, 0.3, 0.05), smoothstep(0.82, 0.98, r));
  return mix(c, vec3f(0.42, 0.12, 0.05), smoothstep(1.0, 1.25, r));
}

// Thin-film colours of oxidised metal, running through the hues with `x`.
fn thinFilm(x: f32) -> vec3f {
  let c: vec3f = vec3f(0.5) + vec3f(0.5) * cos(6.2831853 * (vec3f(x) + vec3f(0.0, 0.36, 0.64)));
  return mix(c * c, vec3f(0.42, 0.4, 0.5), 0.25) * 0.9;
}

// Ground colour of one biome at relative height `t` (0 valley … 1 peak).
fn biomeGround(row: i32, index: i32, t: f32, slope: f32, wet: f32, detail: f32, climate: vec2f, n: vec3f, p: vec3f, spread: vec2f, air: f32, chill: f32) -> Material {
  let low: vec3f = biomeColor(row, index, 2);
  let mid: vec3f = biomeColor(row, index, 3);
  let high: vec3f = biomeColor(row, index, 4);
  let rock: vec3f = biomeColor(row, index, 5);
  let foliage: vec3f = biomeColor(row, index, 6);
  let info: vec4f = biomeTexel(row, index, 1);
  let material: i32 = i32(info.y);
  var c: vec3f = mix(low, mid, smoothstep(0.0, 0.4, t));
  c = mix(c, high, smoothstep(0.55, 1.0, t));
  // Vegetated materials tint the ground with their foliage.
  if (material == 0 || material == 1 || material == 9 || material == 13) {
    let patches: f32 = smoothstep(-0.25, 0.35, detail);
    c = mix(c, foliage * 0.85, info.w * 0.45 * patches);
  }
  var m: Material;
  m.roughness = 0.9;
  m.emission = vec3f(0.0);
  m.foliage = foliage;
  m.grass = info.w;
  // Cliffs and steep slopes show bare rock.
  let cliff: f32 = smoothstep(0.32, 0.62, slope + detail * 0.08);
  c = mix(c, rock, cliff);
  m.grass = m.grass * (1.0 - cliff);
  if (material == 14) {
    // From far away the rings blur into the colour of the ground around them.
    let q: vec3f = n * (70.0 * biomeTexel(row, index, 0).w) + planetTexel(row, 0).xyz + vec3f(f32(index) * 13.1);
    let seen: f32 = 1.0 - smoothstep(0.08, 0.3, spread.x * 70.0 * biomeTexel(row, index, 0).w * 2.6);
    let r: f32 = select(2.0, poolRadius(q), seen > 0.0);
    let ring: f32 = (1.0 - smoothstep(1.15, 1.6, r + detail * 0.12)) * seen;
    c = mix(c, springRing(r + detail * 0.06), ring);
    m.roughness = mix(0.9, 0.12, (1.0 - smoothstep(0.55, 0.8, r)) * seen);
    m.grass = m.grass * (1.0 - ring);
  }
  if (material == 15) {
    c = mix(c, thinFilm(t * 2.6 + slope * 0.35 + detail * 0.3), 0.55);
    m.roughness = 0.3;
  }
  // Snow on cold biomes, and above the snow line anywhere. Without an
  // atmosphere nothing falls: only a thin frost settles on the coldest ground.
  let snowfall: f32 = smoothstep(0.0, 0.05, air);
  var snow: f32 = (1.0 - smoothstep(info.z - 0.04, info.z + 0.04, climate.x)) * mix(0.45, 1.0, snowfall);
  snow = max(snow, smoothstep(0.88, 1.12, chill + detail * 0.12) * snowfall);
  snow = snow * (1.0 - smoothstep(0.45, 0.75, slope));
  if (material == 4 || material == 5) {
    snow = max(snow, 0.85);
  }
  m.snow = snow;
  let snowColor: vec3f = select(vec3f(0.92, 0.95, 1.0), vec3f(0.72, 0.86, 0.96), material == 5);
  c = mix(c, snowColor, snow);
  m.grass = m.grass * (1.0 - snow);
  if (material == 5 || material == 8) {
    m.roughness = 0.25;
  }
  if (material == 11) {
    m.roughness = 0.35;
  }
  // Wet sand / mud near shores.
  c = c * (1.0 - wet * 0.35);
  m.albedo = c;
  // Night-time glow: lava cracks, bioluminescence, crystals.
  let glow: vec3f = biomeColor(row, index, 7);
  let strength: f32 = biomeTexel(row, index, 3).w;
  if (strength > 0.0) {
    // Patches of glow; once a pixel spans many of them, their average.
    let glowAa: f32 = smoothstep(0.15, 0.6, spread.y * 900.0);
    var pattern: f32 = mix(smoothstep(0.55, 0.85, 0.5 + detail), 0.16, glowAa);
    if (material == 7) {
      // A dark crust split into plates: thin veins of melt with a dull glow
      // around them, finer cracks in between, and fields that have already
      // cooled. Once a pixel spans several cracks, their mean brightness
      // stands in for them instead of sparkling.
      let q: vec3f = p * 900.0;
      let crackAa: f32 = glowAa;
      var cracks: vec3f = vec3f(0.0);
      for (var i: i32 = 0; i < 3; i = i + 1) {
        cracks[i] = gnoise(select(select(q * 0.21 + vec3f(8.0), q * 5.7 + vec3f(3.1), i == 1), q, i == 0));
      }
      let vein: f32 = max(1.0 - abs(cracks.x), 0.0);
      let fine: f32 = max(1.0 - abs(cracks.y), 0.0);
      let fineAa: f32 = 1.0 - smoothstep(0.15, 0.6, spread.y * 900.0 * 5.7);
      let heat: f32 = smoothstep(-0.35, 0.4, cracks.z);
      let near: f32 = pow(vein, 34.0) + pow(vein, 9.0) * 0.16 + pow(fine, 22.0) * 0.3 * fineAa * smoothstep(0.45, 0.95, vein);
      pattern = mix(near, 0.055, crackAa) * mix(0.12, 1.0, heat) * (1.0 - cliff * 0.65) + (1.0 - smoothstep(0.0, 0.06, t)) * 0.12;
    }
    m.emission = glow * strength * pattern;
  }
  return m;
}

// Full surface material at direction `n` with height `h` (planet radii).
fn surfaceMaterial(row: i32, planet: Planet, n: vec3f, h: f32, slope: f32, climate: vec2f, detail: f32) -> Material {
  let top: vec3f = topBiomes(row, planet, climate);
  let meters: f32 = planetTexel(row, 2).y * 100000.0;
  let shore: f32 = select(0.0, 1.0 - smoothstep(0.0, 9.0 / meters, h), planet.water > 0.5 && planet.water < 1.5);
  let air: f32 = planetTexel(row, 5).w;
  // How close the ground lies to the snow line: a matter of metres and of
  // warmth, whatever the biome's own relief is.
  let warmth: f32 = planetTexel(row, 13).x * 0.7 + climate.x * 0.5;
  let chill: f32 = h * meters / mix(250.0, 2300.0, clamp(warmth, 0.0, 1.0));
  // Low biomes on high ground keep their own colours: allow for the land
  // they stand on.
  let base: f32 = 260.0 / meters;
  // Where the point really is: patterns taken from the bare direction would
  // smear down every cliff.
  let p: vec3f = n * (1.0 + h);
  // How fast direction and place change across a pixel. Taken here, once:
  // derivatives do not belong inside the loop below.
  let spread: vec2f = vec2f(length(fwidth(n)), length(fwidth(p)));
  let w: f32 = smoothstep(0.0, 1.0, top.z + detail * 0.18);
  var m: Material;
  m.albedo = vec3f(0.0);
  m.roughness = 0.0;
  m.emission = vec3f(0.0);
  m.snow = 0.0;
  m.foliage = vec3f(0.0);
  m.grass = 0.0;
  for (var i: i32 = 0; i < 2; i = i + 1) {
    let part: f32 = select(1.0 - w, w, i == 0);
    if (part <= 0.0) {
      continue;
    }
    let index: i32 = i32(select(top.y, top.x, i == 0));
    let amp: f32 = max(biomeTexel(row, index, 0).z, 0.0005);
    let g: Material = biomeGround(row, index, h / (amp + base), slope, shore * 0.5, detail, climate, n, p, spread, air, chill);
    m.albedo = m.albedo + g.albedo * part;
    m.roughness = m.roughness + g.roughness * part;
    m.emission = m.emission + g.emission * part;
    m.snow = m.snow + g.snow * part;
    m.foliage = m.foliage + g.foliage * part;
    m.grass = m.grass + g.grass * part;
  }
  // Beaches on water worlds.
  if (shore > 0.0) {
    let sand: vec3f = vec3f(0.76, 0.68, 0.5);
    let beach: f32 = smoothstep(0.0, 0.6, shore) * (1.0 - m.snow) * (1.0 - smoothstep(0.4, 0.7, slope));
    m.albedo = mix(m.albedo, sand, beach);
    m.grass = m.grass * (1.0 - beach);
  }
  // Fine colour variation.
  m.albedo = m.albedo * (0.9 + detail * 0.2);
  return m;
}

// Banded gas-giant cloud tops (rows 8..11 hold the band palette).
fn gasColor(row: i32, planet: Planet, n: vec3f, time: f32) -> vec3f {
  let turbulence: f32 = planet.turbulence;
  let q: vec3f = n * 3.0 + planet.offset * 0.1;
  // x = warp of the bands, y = their waver, z = storms, which ride the warp.
  var sums: vec3f = vec3f(0.0);
  for (var i: i32 = 0; i < 3; i = i + 1) {
    var at: vec3f = q * vec3f(1.0, 3.0, 1.0) + vec3f(time * 0.01, 0.0, 0.0);
    if (i == 1) {
      at = q * 0.7;
    } else if (i == 2) {
      at = q * vec3f(2.0, 6.0, 2.0) + vec3f(sums.x * 1.4 * turbulence);
    }
    sums[i] = fbm(at, select(4, 2, i == 1));
  }
  let warp: f32 = sums.x * 0.35 * turbulence;
  let lat: f32 = n.y + warp * 0.25;
  let band: f32 = sin(lat * 18.0 + sums.y * 3.0) * 0.5 + 0.5;
  let fine: f32 = sin(lat * 61.0 + warp * 8.0) * 0.5 + 0.5;
  let storm: f32 = smoothstep(0.55, 0.8, sums.z + 0.2);
  var c: vec3f = mix(planetTexel(row, 8).rgb, planetTexel(row, 9).rgb, band);
  c = mix(c, planetTexel(row, 10).rgb, fine * 0.35);
  c = mix(c, planetTexel(row, 11).rgb, storm * 0.45 * turbulence);
  return c;
}

// Cloud cover in 0..1 at body direction n (already rotated by the cloud drift).
fn cloudDensity(n: vec3f, offset: vec3f, cover: f32, octaves: i32) -> f32 {
  let q: vec3f = n * 3.2 + offset * 0.2;
  // Three sums to warp the sky, then two for the clouds themselves.
  let shifts: vec3f = vec3f(0.0, 7.3, 3.1);
  var warp: vec3f = vec3f(0.0);
  var d: f32 = 0.5;
  for (var i: i32 = 0; i < 5; i = i + 1) {
    var at: vec3f = q * 0.7;
    if (i < 3) {
      at = at + vec3f(shifts[i]);
    } else if (i == 3) {
      at = q + warp;
    } else {
      at = q * 4.1 + warp;
    }
    let sum: f32 = fbm(at, select(2, octaves, i == 3));
    if (i < 3) {
      warp[i] = sum * 1.4;
    } else {
      d = d + sum * select(0.22, 1.0, i == 3) * 1.55;
    }
  }
  return smoothstep(1.0 - cover, 1.0 - cover + 0.3, d);
}

// Flora kinds that form a canopy (see FLORA_KINDS in world/floraMeshes.ts).
fn isTreeKind(kind: i32) -> bool {
  return kind <= 6 || kind == 14 || kind == 21 || kind == 23 || kind == 24 || kind == 26 || kind == 27 || kind == 28 || kind == 35;
}

// How densely trees cover a biome (0..1), for distant forest colouring.
fn canopyDensity(row: i32, biome: i32) -> f32 {
  var density: f32 = 0.0;
  for (var k: i32 = 0; k < 4; k = k + 1) {
    let entry: vec4f = biomeTexel(row, biome, 8 + k);
    if (entry.x >= 0.0 && isTreeKind(i32(entry.x))) {
      density = density + entry.y;
    }
  }
  return min(density, 1.0);
}
