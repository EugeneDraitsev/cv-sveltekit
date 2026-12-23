// Everything behind the galaxy and the star systems, one fullscreen pass at
// full resolution: stars, distant galaxies, nebulae from the baked gas field
// and the galaxy's own light, which was marched at reduced resolution.
// Requires common.wgsl, sky.wgsl, galaxy.wgsl, `skyTex` and `marchTex`.

// Cube-face coordinates of a direction: xy in -1..1, z = face id (0..5).
fn skyFace(rd: vec3f) -> vec3f {
  let a: vec3f = abs(rd);
  if (a.x >= a.y && a.x >= a.z) {
    return vec3f(rd.z / a.x, rd.y / a.x, select(1.0, 0.0, rd.x > 0.0));
  }
  if (a.y >= a.z) {
    return vec3f(rd.x / a.y, rd.z / a.y, select(3.0, 2.0, rd.y > 0.0));
  }
  return vec3f(rd.x / a.z, rd.y / a.z, select(5.0, 4.0, rd.z > 0.0));
}

// One layer of stars: at most one per cell of an n × n grid on each cube face,
// drawn as a pixel-sized Gaussian whose total light does not depend on the
// render resolution. `density` is the fraction of cells holding a star.
fn starLayer(face: vec3f, n: f32, seed: f32, density: f32, flux: f32, pixel: f32) -> vec3f {
  let g: vec2f = (face.xy * 0.5 + vec2f(0.5)) * n;
  let cell: vec2f = floor(g);
  let h: vec3f = hash33(vec3f(cell, face.z * 131.0 + seed));
  if (h.z > density) {
    return vec3f(0.0);
  }
  let h2: vec3f = hash33(vec3f(cell.yx + vec2f(seed), face.z + 17.0));
  let offset: vec2f = (g - cell) - (vec2f(0.3) + h2.xy * 0.4);
  // Angle per face unit shrinks toward the face edges (d atan x / dx).
  let radians: f32 = length(offset) * (2.0 / n) / (1.0 + dot(face.xy, face.xy));
  let sigma: f32 = pixel * 0.65;
  let b: f32 = flux * (0.12 + pow(h2.z, 7.0));
  // A slow shimmer, each star on its own beat: the field breathes, it does not flash.
  let twinkle: f32 = 1.0 + 0.3 * sin(galaxy.adapt.w * (0.7 + h2.x * 1.6) + h2.y * TAU);
  let color: vec3f = kelvinColor(2800.0 + hash31(vec3f(cell, seed + 3.0)) * 9500.0);
  return color * (b * twinkle * exp(-(radians * radians) / (sigma * sigma)));
}

// Distant galaxies: sparse, tiny and faint; ellipticals and inclined spirals.
fn farGalaxies(face: vec3f, pixel: f32) -> vec3f {
  let n: f32 = 9.0;
  let g: vec2f = (face.xy * 0.5 + vec2f(0.5)) * n;
  let cell: vec2f = floor(g);
  let h: vec3f = hash33(vec3f(cell, face.z * 57.0 + 401.0));
  if (h.z > 0.6) {
    return vec3f(0.0);
  }
  let h2: vec3f = hash33(vec3f(cell.yx, face.z + 913.0));
  let scale: f32 = (2.0 / n) / (1.0 + dot(face.xy, face.xy));
  let d: vec2f = ((g - cell) - (vec2f(0.3) + h.xy * 0.4)) * scale;
  let size: f32 = mix(0.005, 0.022, pow(h2.x, 2.5));
  let angle: f32 = h2.y * TAU;
  let q: f32 = mix(0.22, 1.0, h2.z);
  let ca: f32 = cos(angle);
  let sa: f32 = sin(angle);
  let local: vec2f = vec2f(ca * d.x + sa * d.y, -sa * d.x + ca * d.y);
  // Never sharper than a pixel or two: tiny galaxies read as soft smudges.
  let soft: f32 = max(size, pixel * 1.6);
  let r: f32 = length(vec2f(local.x, local.y / q)) / soft;
  if (r > 4.0) {
    return vec3f(0.0);
  }
  let spiral: bool = hash31(vec3f(cell, face.z + 77.0)) > 0.45;
  let bulge: f32 = exp(-r * r * 9.0);
  var disk: f32 = exp(-r * 2.4);
  var color: vec3f = vec3f(1.0, 0.86, 0.66);
  if (spiral) {
    let phi: f32 = atan2(local.y / q, local.x);
    let arms: f32 = 0.55 + 0.45 * sin(2.0 * phi - 5.5 * log(r + 0.08));
    disk = disk * mix(1.0, arms, smoothstep(0.15, 0.6, r)) * 0.8;
    color = mix(vec3f(0.62, 0.74, 1.0), vec3f(1.0, 0.85, 0.62), bulge);
  }
  let peak: f32 = 0.11 * mix(0.35, 1.0, h.x) * (size / soft) * (size / soft);
  return color * (disk + bulge * 1.4) * peak;
}

// The baked gas field (sky.wgsl) in direction `d`.
fn skyField(d: vec3f) -> vec4f {
  let size: f32 = f32(textureDimensions(skyTex).x);
  let uv: vec2f = octEncode(d) * (0.5 - SKY_BORDER / size) + vec2f(0.5);
  return textureSampleLevel(skyTex, linearSampler, uv, 0.0);
}

// Two reads of the field drifting slowly against each other: the gas flows
// through its own shapes without the noise ever being evaluated again.
fn flowingField(d: vec3f) -> vec4f {
  let drift: f32 = galaxy.adapt.w * 0.0007;
  let a: vec4f = skyField(rotateAxis(d, vec3f(0.6, 0.64, 0.48), drift));
  let b: vec4f = skyField(rotateAxis(d, vec3f(-0.36, 0.48, 0.8), -drift));
  return vec4f(a.x, b.y, a.z, b.w);
}

// Emission clouds threaded with dark dust, fixed to the sky far behind the
// disk. Returns colour and a dust factor.
fn skyClouds(rd: vec3f) -> vec4f {
  let a: f32 = exp(-(1.0 - dot(rd, vec3f(-0.7799, -0.1800, -0.5999))) * 5.0);
  let b: f32 = exp(-(1.0 - dot(rd, vec3f(0.0501, -0.6217, -0.7816))) * 6.0);
  let c: f32 = exp(-(1.0 - dot(rd, vec3f(0.6194, 0.3796, 0.6893))) * 4.0);
  // A portrait or square hero (a phone) shows the sky only above and below the
  // disk, where the clouds above miss. Two more lobes frame the opening view
  // there (upper right, lower left), faded out on wide screens. They hold
  // still around the galaxy while the sky turns, so the gas drifts through
  // them instead of carrying them out of the frame.
  let narrow: f32 = 1.0 - smoothstep(1.2, 1.8, galaxy.viewport.w);
  let world: vec3f = worldFromSky(rd);
  let d: f32 = exp(-(1.0 - dot(world, vec3f(-0.331, -0.261, -0.907))) * 30.0);
  let e: f32 = exp(-(1.0 - dot(world, vec3f(-0.545, -0.626, -0.576))) * 30.0);
  let lobes: f32 = (d * 1.5 + e) * narrow;
  let field: f32 = a + b * 0.9 + c * 0.7 + lobes * 0.6;
  let f: vec4f = flowingField(rd);
  // Inside those lobes the noise shapes the gas but never empties it (it can
  // leave a whole corner bare).
  let gas: f32 = max(smoothstep(0.4, 0.82, f.x), lobes * (0.3 + 0.7 * smoothstep(0.2, 0.8, f.x)));
  let knots: f32 = f.y * f.y * 2.4;
  // Each cloud has its own gas: hydrogen rose, ionised violet, dusty amber;
  // oxygen teal and blue run through all of them.
  let own: vec3f = (vec3f(0.80, 0.17, 0.38) * (a + lobes) + vec3f(0.42, 0.20, 0.95) * b + vec3f(0.92, 0.42, 0.16) * c) / (a + b + c + lobes + 0.0001);
  let oxygen: f32 = smoothstep(0.42, 0.68, f.z) * (1.0 - 0.6 * min(lobes, 1.0));
  let tint: vec3f = mix(own, vec3f(0.12, 0.52, 0.78), oxygen * 0.8);
  // Dust: soft dark clouds with wispy edges, darkest where the gas is.
  let dust: f32 = 1.0 - smoothstep(0.5, 0.72, f.w) * 0.6 * smoothstep(0.05, 0.4, field);
  let glow: vec3f = tint * gas * (0.25 + knots) * field * 0.17 * galaxy.look.z;
  return vec4f(glow, dust);
}

// The nebula around the star system the camera is in (rgb), and how much of
// what lies behind it shows through (a).
fn systemNebula(rd: vec3f) -> vec4f {
  let strength: f32 = galaxy.nebulaA.w;
  if (strength < 0.001) {
    return vec4f(0.0, 0.0, 0.0, 1.0);
  }
  // Composed for the overview each visit opens on: turning about its line of
  // sight gives every system its own arrangement and always fills the frame.
  let turn: f32 = galaxy.nebulaB.w;
  let d: vec3f = rotateAxis(rotateY(rd, galaxy.screen.y), vec3f(-0.566, -0.352, -0.745), turn);
  let f: vec4f = flowingField(rotateAxis(d, vec3f(0.36, 0.48, 0.8), turn * 2.7));
  // A band across the sky (seen edge on, like a real complex) plus one bright
  // cloud, so there is always a dark side to rest the eye on.
  let across: f32 = dot(d, vec3f(-0.309, 0.869, -0.406)) + (f.z - 0.5) * 0.6;
  let band: f32 = exp(-across * across * 5.0);
  let heart: f32 = exp(-(1.0 - dot(d, vec3f(-0.177, -0.319, -0.931))) * 3.0);
  let reach: f32 = (band * 0.75 + heart) * mix(0.6, 1.0, galaxy.nebulaC.w);
  let gas: f32 = smoothstep(0.36, 0.74, f.x + (reach - 0.6) * 0.22) * reach;
  let mixing: f32 = smoothstep(0.38, 0.64, f.z);
  let broad: vec3f = mix(galaxy.nebulaA.rgb, galaxy.nebulaB.rgb, mixing);
  let sheets: f32 = pow(max(f.y, 0.0), 3.0) * 5.0;
  let soot: f32 = smoothstep(0.46, 0.7, f.w) * min(reach * 1.6, 1.0);
  let light: vec3f = (broad * (0.35 + f.y * 1.1) + mix(broad, galaxy.nebulaC.rgb, 0.65) * sheets * 0.6) * gas;
  let haze: vec3f = mix(galaxy.nebulaB.rgb, galaxy.nebulaA.rgb, band) * (0.05 + 0.1 * reach);
  return vec4f((light * (1.0 - soot * 0.72) + haze) * strength, 1.0 - soot * 0.55 * min(strength * 4.0, 1.0));
}

// A black hole bends the light that passes it: a ray at angle t from it shows
// the sky at t - e*e/t, which wraps the background into a ring.
fn lensed(rd: vec3f) -> vec3f {
  if (galaxy.lens.w <= 0.0) {
    return rd;
  }
  let along: f32 = dot(rd, galaxy.lens.xyz);
  let side: vec3f = rd - galaxy.lens.xyz * along;
  let sine: f32 = length(side);
  if (along <= 0.0 || sine < 0.00001) {
    return rd;
  }
  let angle: f32 = atan2(sine, along);
  let bent: f32 = angle - galaxy.lens.w / angle * exp(-angle * 1.5);
  return galaxy.lens.xyz * cos(bent) + side / sine * sin(bent);
}

// Everything behind the disk: clouds, distant galaxies and two layers of stars.
fn deepSky(rd: vec3f) -> vec3f {
  // The angle of one CSS pixel, so stars keep their size at every pixel density;
  // never under one render pixel, since the stars are sampled once per pixel.
  let pixel: f32 = 2.0 * galaxy.eye.w * max(galaxy.screen.x, 1.0) / galaxy.viewport.y;
  let face: vec3f = skyFace(rd);
  let clouds: vec4f = skyClouds(rd);
  var stars: vec3f = starLayer(face, 260.0, 11.0, 0.7, 0.03, pixel);
  stars = stars + starLayer(face, 110.0, 23.0, 0.55, 0.12, pixel);
  stars = stars + starLayer(face, 34.0, 29.0, 0.6, 0.6, pixel);
  let field: f32 = galaxy.adapt.y;
  let base: vec3f = vec3f(0.00012, 0.00020, 0.00040);
  return base + (clouds.rgb * galaxy.screen.w + (stars + farGalaxies(face, pixel)) * (field * galaxy.screen.z)) * clouds.w;
}

// The reduced-resolution volume. Four taps, each exactly half a texel off to
// both sides, weigh any 2×2 pattern alike wherever they fall: what is left of
// rayOffset() cancels out instead of showing as grain.
fn volumeAtScreen(uv: vec2f) -> vec4f {
  let reach: vec2f = vec2f(0.5) / vec2f(textureDimensions(marchTex));
  return (textureSampleLevel(marchTex, linearSampler, uv + reach, 0.0)
    + textureSampleLevel(marchTex, linearSampler, uv + reach * vec2f(-1.0, 1.0), 0.0)
    + textureSampleLevel(marchTex, linearSampler, uv - reach, 0.0)
    + textureSampleLevel(marchTex, linearSampler, uv + reach * vec2f(1.0, -1.0), 0.0)) * 0.25;
}

// The whole background: deep sky behind the galaxy's light and dust.
fn skyComposite(rdWorld: vec3f, uv: vec2f) -> vec3f {
  let rd: vec3f = lensed(rdWorld);
  let march: vec4f = volumeAtScreen(uv);
  // Inside a star system the eye adapts to the sun: the galaxy dims to a band.
  let far: vec3f = march.rgb * galaxy.adapt.x + deepSky(skyFromWorld(rd)) * dustVeil(march.a);
  let nebula: vec4f = systemNebula(rd);
  return far * nebula.a + nebula.rgb;
}
