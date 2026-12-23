// Bloom chain and filmic tone mapping.
// Requires common.wgsl and the `post` uniforms.

// Whatever a shader got wrong in one pixel stays in that pixel: clamping turns
// a NaN into black, which bloom would otherwise spread into a bright blot.
fn bloomTap(uv: vec2f) -> vec3f {
  return clamp(textureSampleLevel(srcTex, linearSampler, uv, 0.0).rgb, vec3f(0.0), vec3f(6.0e4));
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

// The picture as it will be shown at `uv`, bloom included; alpha as stored.
fn graded(uv: vec2f, glow: vec3f) -> vec4f {
  let hdr: vec4f = textureSampleLevel(srcTex, linearSampler, uv, 0.0);
  return vec4f(acesFilm((clamp(hdr.rgb, vec3f(0.0), vec3f(6.0e4)) + glow) * post.look.x), hdr.a);
}

fn brightness(c: vec3f) -> f32 {
  return sqrt(luminance(c));
}

// Smooths the stair steps of terrain and plant outlines: finds the direction
// of an edge from four neighbours and averages along it (after FXAA).
fn smoothed(uv: vec2f, glow: vec3f) -> vec3f {
  let texel: vec2f = vec2f(1.0) / post.viewport.xy;
  let centre: vec4f = graded(uv, glow);
  let a: vec4f = graded(uv + texel * vec2f(-1.0, -1.0), glow);
  let b: vec4f = graded(uv + texel * vec2f(1.0, -1.0), glow);
  let c: vec4f = graded(uv + texel * vec2f(-1.0, 1.0), glow);
  let d: vec4f = graded(uv + texel * vec2f(1.0, 1.0), glow);
  let m: f32 = brightness(centre.rgb);
  let nw: f32 = brightness(a.rgb);
  let ne: f32 = brightness(b.rgb);
  let sw: f32 = brightness(c.rgb);
  let se: f32 = brightness(d.rgb);
  let low: f32 = min(m, min(min(nw, ne), min(sw, se)));
  let high: f32 = max(m, max(max(nw, ne), max(sw, se)));
  // Flat, or next to a speck of snow or a spark: leave it.
  if (high - low < max(0.03, high * 0.1) || centre.a + a.a + b.a + c.a + d.a > 0.002) {
    return centre.rgb;
  }
  var along: vec2f = vec2f((sw + se) - (nw + ne), (nw + sw) - (ne + se));
  let shortest: f32 = min(abs(along.x), abs(along.y)) + max((nw + ne + sw + se) * 0.03, 0.008);
  along = clamp(along / shortest, vec2f(-8.0), vec2f(8.0)) * texel;
  let near: vec3f = (graded(uv - along * 0.1667, glow).rgb + graded(uv + along * 0.1667, glow).rgb) * 0.5;
  let wide: vec3f = near * 0.5 + (graded(uv - along * 0.5, glow).rgb + graded(uv + along * 0.5, glow).rgb) * 0.25;
  let l: f32 = brightness(wide);
  return select(wide, near, l < low || l > high);
}

fn composite(ndc: vec2f, uv: vec2f, pixel: vec2f) -> vec4f {
  var glow: vec3f = textureSampleLevel(bloom0, linearSampler, uv, 0.0).rgb * 0.18
    + textureSampleLevel(bloom1, linearSampler, uv, 0.0).rgb * 0.24
    + textureSampleLevel(bloom2, linearSampler, uv, 0.0).rgb * 0.28
    + textureSampleLevel(bloom3, linearSampler, uv, 0.0).rgb * 0.30;
  glow = glow * post.look.y;
  var col: vec3f = vec3f(0.0);
  if (post.look.z > 0.5) {
    col = smoothed(uv, glow);
  } else {
    col = graded(uv, glow).rgb;
  }
  let centered: vec2f = uv - vec2f(0.5);
  let vignette: f32 = 1.0 - dot(centered, centered) * post.paper.w;
  col = col * vignette;
  // The deepest black is the page colour itself, so the hero has no seam
  // against the page (paper is sRGB, col is linear).
  let lifted: vec3f = pow(post.paper.rgb, vec3f(2.2));
  col = lifted + col * (vec3f(1.0) - lifted);
  var display: vec3f = pow(max(col, vec3f(0.0)), vec3f(1.0 / 2.2));
  // Triangular dither hides banding in the dark gradients. It stays put: new
  // noise every frame would make a still picture hiss.
  let n: f32 = hash21(pixel) + hash21(pixel.yx + vec2f(17.3)) - 1.0;
  display = display + vec3f(n / 255.0);
  return vec4f(display, 1.0);
}
