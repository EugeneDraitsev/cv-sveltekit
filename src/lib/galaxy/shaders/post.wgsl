// Bloom chain and filmic tone mapping.
// Requires common.wgsl and the `post` uniforms.

fn bloomTap(uv: vec2f) -> vec3f {
  return textureSampleLevel(srcTex, linearSampler, uv, 0.0).rgb;
}

// One downsample-and-blur step; the first level also applies a soft threshold.
fn bloomDown(uv: vec2f) -> vec4f {
  let texel: vec2f = vec2f(1.0) / vec2f(textureDimensions(srcTex));
  var col: vec3f = bloomTap(uv) * 0.20;
  col = col + bloomTap(uv + texel * vec2f(1.4, 1.4)) * 0.12;
  col = col + bloomTap(uv + texel * vec2f(-1.4, 1.4)) * 0.12;
  col = col + bloomTap(uv + texel * vec2f(1.4, -1.4)) * 0.12;
  col = col + bloomTap(uv + texel * vec2f(-1.4, -1.4)) * 0.12;
  col = col + bloomTap(uv + texel * vec2f(3.0, 0.0)) * 0.08;
  col = col + bloomTap(uv + texel * vec2f(-3.0, 0.0)) * 0.08;
  col = col + bloomTap(uv + texel * vec2f(0.0, 3.0)) * 0.08;
  col = col + bloomTap(uv + texel * vec2f(0.0, -3.0)) * 0.08;
  if (f32(textureDimensions(srcTex).x) == post.viewport.x) {
    let bright: f32 = max(col.r, max(col.g, col.b));
    col = col * smoothstep(0.2, 1.0, bright);
  }
  return vec4f(min(col, vec3f(64.0)), 1.0);
}

fn acesFilm(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + vec3f(0.03))) / (x * (2.43 * x + vec3f(0.59)) + vec3f(0.14)), vec3f(0.0), vec3f(1.0));
}

// ─── Travel ────────────────────────────────────────────────────────────────

// Colour along the trip: the nebula left behind, white-hot in between, the
// nebula ahead.
fn tripColor(x: f32) -> vec3f {
  return mix(post.warpFrom.rgb, post.warpTo.rgb, smoothstep(0.25, 0.75, x));
}

// One shell of light streaks around the vanishing point. `r` and `turn` are
// polar coordinates there (turn in 0..1); streaks run outwards with `run`.
fn streaks(r: f32, turn: f32, count: f32, seed: f32, run: f32, stretch: f32) -> vec3f {
  let lane: f32 = floor(turn * count);
  let h: vec3f = hash33(vec3f(lane, seed, 7.0));
  let h2: vec3f = hash33(vec3f(seed + 31.0, lane, 3.0));
  // Depth of the head: perspective packs far streaks toward the centre.
  let head: f32 = fract(h.x + run * (0.55 + 0.9 * h.y));
  let near: f32 = head * head * 1.9 + 0.02;
  let len: f32 = near * stretch * (0.35 + 0.65 * h.z);
  let along: f32 = (near - r) / max(len, 0.0001);
  let body: f32 = smoothstep(0.0, 0.04, along) * (1.0 - smoothstep(0.1, 1.0, along));
  // Width in units of the lane, thinner far away so it stays a line.
  let across: f32 = abs(fract(turn * count) - 0.5 - (h2.x - 0.5) * 0.5);
  let width: f32 = 0.06 + 0.16 * h2.y * h2.y;
  let line: f32 = 1.0 - smoothstep(width * 0.3, width, across);
  let tint: vec3f = mix(tripColor(h2.z * 0.6 + post.warpFrom.w * 0.7), vec3f(0.85, 0.93, 1.0), 0.35 + 0.4 * h.z);
  return tint * (body * line * smoothstep(0.0, 0.25, head) * (0.4 + 1.6 * h.y * h.y));
}

// The tunnel itself: streaks over flowing gas, brightest around its walls.
fn tunnel(p: vec2f, strength: f32) -> vec3f {
  let r: f32 = length(p);
  let angle: f32 = atan2(p.y, p.x);
  let turn: f32 = fract(angle / TAU + 0.5);
  let run: f32 = post.warp.y;
  let stretch: f32 = 0.25 + 0.65 * strength;
  var light: vec3f = streaks(r, turn, 96.0, 1.0, run, stretch);
  light = light + streaks(r, turn, 150.0, 2.0, run * 0.8, stretch * 0.8) * 0.8;
  light = light + streaks(r, turn, 61.0, 3.0, run * 1.25, stretch) * 0.9;
  // Gas in tunnel coordinates (the circle, and depth as log r): no seam. Low
  // frequency along the tunnel, high around it: long silken curtains.
  let depth: f32 = log(r + 0.06);
  let ring: vec2f = vec2f(cos(angle), sin(angle));
  let flow: f32 = noise3(vec3f(ring * 1.4, depth * 0.8 - run * 0.9));
  let sway: f32 = (flow - 0.5) * 1.6;
  let q: vec3f = vec3f(ring.x * cos(sway) - ring.y * sin(sway), ring.x * sin(sway) + ring.y * cos(sway), depth * 0.7 - run * 1.15);
  let broad: f32 = noise3(vec3f(q.xy * 2.1, q.z * 1.2 + 4.0));
  let fold: f32 = noise3(vec3f(q.xy * 5.5, q.z * 1.7 + 9.0));
  let silk: f32 = noise3(vec3f(q.xy * 14.0, q.z * 2.1 + broad * 1.5));
  let curtain: f32 = 0.12 + smoothstep(0.2, 0.85, broad) * (0.45 + 0.75 * fold * fold) + pow(silk, 3.0) * 0.55 * fold;
  let walls: f32 = smoothstep(0.02, 0.6, r);
  // Three tones: the place left behind, the place ahead, and their mixture lit
  // from within.
  let hue: vec3f = mix(tripColor(post.warpFrom.w * 1.1 - 0.05), tripColor(1.1 - post.warpFrom.w), smoothstep(0.32, 0.68, flow) * 0.65);
  let lit: vec3f = mix(hue, vec3f(1.0, 0.95, 0.9) * (hue.r + hue.g + hue.b) * 0.5, silk * silk * 0.35);
  let fog: vec3f = lit * curtain * walls * 0.62;
  // The way ahead glows in the colour of the destination.
  let ahead: vec3f = post.warpTo.rgb / max(max(post.warpTo.r, post.warpTo.g), max(post.warpTo.b, 0.0001));
  let mouth: vec3f = mix(ahead, vec3f(1.0), 0.6) * exp(-r * r * 260.0) * 1.3 + ahead * exp(-r * 7.0) * 0.26;
  return light * smoothstep(0.02, 0.22, r) * 1.4 + fog + mouth;
}

// The scene stretched toward the vanishing point, its colours pulled apart.
fn rushing(uv: vec2f, strength: f32, jitter: f32) -> vec3f {
  let centre: vec2f = ndcToUv(post.warp.zw);
  let ray: vec2f = (uv - centre) * strength;
  var sum: vec3f = vec3f(0.0);
  var total: vec3f = vec3f(0.0);
  for (var i: i32 = 0; i < 11; i = i + 1) {
    // Jittered per pixel, or bright stars break up into strings of beads.
    let x: f32 = (f32(i) + jitter) / 11.0;
    // Blue leads, red trails: a rainbow edge on anything bright.
    let w: vec3f = vec3f(0.35 + x, 1.0 - abs(x - 0.5), 1.35 - x);
    let tap: vec3f = textureSampleLevel(srcTex, linearSampler, uv - ray * x * 0.34, 0.0).rgb;
    sum = sum + min(tap, vec3f(6.0)) * w;
    total = total + w;
  }
  return sum / total;
}

// Air glowing around the camera on the way down: hot at the rim, with
// tongues of flame running back from the point of flight.
fn entryGlow(p: vec2f) -> vec3f {
  let r: f32 = length(p);
  let angle: f32 = atan2(p.y, p.x);
  let q: vec3f = vec3f(cos(angle) * 2.2, sin(angle) * 2.2, log(r + 0.1) * 1.6 - post.viewport.z * 2.6);
  let tongues: f32 = noise3(q * 1.7) * 0.65 + noise3(q * 4.3) * 0.35;
  let rim: f32 = smoothstep(0.35, 1.25, r + (tongues - 0.5) * 0.55);
  let hot: vec3f = mix(post.entry.rgb, vec3f(1.0, 0.86, 0.62), rim * rim * tongues);
  return hot * rim * (0.35 + tongues) * post.entry.w;
}

fn composite(ndc: vec2f, uv: vec2f, pixel: vec2f) -> vec4f {
  var hdr: vec3f = textureSampleLevel(srcTex, linearSampler, uv, 0.0).rgb;
  let glow: vec3f = textureSampleLevel(bloom0, linearSampler, uv, 0.0).rgb * 0.18
    + textureSampleLevel(bloom1, linearSampler, uv, 0.0).rgb * 0.24
    + textureSampleLevel(bloom2, linearSampler, uv, 0.0).rgb * 0.28
    + textureSampleLevel(bloom3, linearSampler, uv, 0.0).rgb * 0.30;
  var bloom: f32 = post.look.y;
  let aspect: f32 = post.viewport.x / post.viewport.y;
  let warp: f32 = post.warp.x;
  if (warp > 0.002) {
    // Bright cores would smear into blobs: the rush and the tunnel take over
    // from them, and extra bloom melts the edges.
    let p: vec2f = (ndc - post.warp.zw) * vec2f(aspect, 1.0) * 0.72;
    hdr = mix(hdr, rushing(uv, warp, hash21(pixel + vec2f(fract(post.viewport.z) * 53.0, 7.7))), min(warp * 2.5, 1.0)) * (1.0 - warp * 0.35) + tunnel(p, warp) * warp * warp * (1.6 - 0.6 * warp);
    bloom = bloom + warp * 0.2;
  }
  if (post.entry.w > 0.002) {
    hdr = hdr + entryGlow(ndc * vec2f(aspect, 1.0) * 0.8);
  }
  var col: vec3f = acesFilm((hdr + glow * bloom) * post.look.x);
  let centered: vec2f = uv - vec2f(0.5);
  let vignette: f32 = 1.0 - dot(centered, centered) * post.paper.w;
  col = col * vignette;
  // The deepest black is the page colour itself, so the hero has no seam
  // against the page (paper is sRGB, col is linear).
  let lifted: vec3f = pow(post.paper.rgb, vec3f(2.2));
  col = lifted + col * (vec3f(1.0) - lifted);
  var display: vec3f = pow(max(col, vec3f(0.0)), vec3f(1.0 / 2.2));
  // Triangular dither hides banding in the dark gradients.
  let n: f32 = hash21(pixel + vec2f(fract(post.viewport.z) * 61.0)) + hash21(pixel.yx + vec2f(17.3)) - 1.0;
  display = display + vec3f(n / 255.0);
  return vec4f(display, 1.0);
}
