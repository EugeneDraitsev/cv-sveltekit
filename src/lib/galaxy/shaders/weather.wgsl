// Everything that lives in a planet's sky apart from its air and clouds:
// polar lights, shooting stars, rainbows and halos. Requires common, noise,
// atmosphere and the `pl` uniform block.

// Curtains of polar light seen from below, marched through a thin shell
// above the air. `dither` (0..1) hides the few steps.
fn auroraAbove(ro: vec3f, rd: vec3f, dither: f32) -> vec3f {
  let base: f32 = 1.0 + pl.cloud.y * 1.6;
  let near: vec2f = sphereHit(ro, rd, base);
  let far: vec2f = sphereHit(ro, rd, base + 0.03);
  if (far.y <= 0.0 || near.y <= 0.0 || near.x > 0.0) {
    return vec3f(0.0);
  }
  let ds: f32 = min(far.y - near.y, 0.16) / 12.0;
  let time: f32 = pl.viewport.z;
  var sum: vec3f = vec3f(0.0);
  for (var i: i32 = 0; i < 12; i = i + 1) {
    let p: vec3f = ro + rd * (near.y + (f32(i) + dither) * ds);
    let r: f32 = length(p);
    let n: vec3f = p / r;
    let up: f32 = (r - base) / 0.03;
    let fold: f32 = gnoise(n * 14.0 + vec3f(0.0, time * 0.02, 0.0)) * 0.9;
    let ridge: f32 = max(1.0 - abs(gnoise(n * vec3f(9.0, 26.0, 9.0) + vec3f(fold, time * 0.015, fold))), 0.0);
    let curtain: f32 = pow(ridge, 16.0);
    // Fine rays run along the curtain and flicker as they drift.
    let rays: f32 = 0.55 + 0.45 * gnoise(n * 170.0 + vec3f(time * 0.25, 0.0, fold * 3.0));
    let fall: f32 = smoothstep(0.0, 0.08, up) * exp(-up * 2.6);
    let tint: vec3f = mix(pl.aurora.rgb, vec3f(0.62, 0.16, 0.95), smoothstep(0.12, 0.75, up));
    sum = sum + tint * (curtain * rays * fall);
  }
  // Long grazing paths near the horizon would add up to a white wall.
  let haze: f32 = smoothstep(0.02, 0.2, dot(rd, normalize(ro)));
  return sum * (ds * 58.0 * pl.aurora.w * haze);
}

// A shooting star now and then: two independent slots of a few seconds.
fn meteors(rd: vec3f, up: vec3f) -> vec3f {
  let side: vec3f = normalize(cross(up, vec3f(0.31, 0.2, 0.93)));
  let other: vec3f = cross(up, side);
  var sum: vec3f = vec3f(0.0);
  for (var k: i32 = 0; k < 2; k = k + 1) {
    let clock: f32 = pl.viewport.z / 4.3 + f32(k) * 0.5;
    let slot: f32 = floor(clock);
    let h: vec3f = hash33(vec3f(slot, f32(k) * 7.0, 3.7));
    let phase: f32 = (clock - slot) * 4.3 / (0.5 + h.z * 0.6);
    if (h.x < 0.45 && phase < 1.0) {
      let around: f32 = TAU * h.y;
      let start: vec3f = normalize(up * (0.45 + h.z * 0.8) + side * cos(around) + other * sin(around));
      let drift: vec3f = normalize(cross(start, side * sin(around * 3.0) + up * 0.4 + other));
      let head: vec3f = normalize(start + drift * (phase * (0.35 + h.z * 0.3)));
      let q: vec3f = rd - head;
      let behind: f32 = -dot(q, drift);
      let across: f32 = length(q + drift * behind);
      let trail: f32 = smoothstep(-0.002, 0.004, behind) * exp(-max(behind, 0.0) * 16.0);
      let width: f32 = 0.0011 + pl.eye.w / pl.viewport.y;
      let glow: f32 = exp(-across * across / (width * width));
      sum = sum + vec3f(0.75, 0.9, 1.0) * (glow * trail * sin(phase * PI) * 1.8);
    }
  }
  return sum;
}

// Rainbow colours over x = 0 (violet, inner edge) … 1 (red, outer edge).
fn rainbow(x: f32) -> vec3f {
  let c: vec3f = vec3f(1.0) - abs(vec3f(x * 1.5) - vec3f(1.3, 0.8, 0.3)) * vec3f(1.8, 2.2, 2.4);
  return max(c, vec3f(0.0)) * smoothstep(0.0, 0.12, x) * (1.0 - smoothstep(0.88, 1.0, x));
}

// Light bent by what is in the air: rain draws a double bow opposite the
// sun, ice crystals a halo with two mock suns round it.
fn skyOptics(rd: vec3f, sun: vec3f, up: vec3f) -> vec3f {
  let kind: f32 = pl.weather.x;
  let mu: f32 = dot(rd, sun);
  let sunUp: f32 = smoothstep(0.0, 0.12, dot(sun, up));
  if (kind > 1.5 && kind < 2.5) {
    let angle: f32 = acos(clamp(-mu, -1.0, 1.0));
    let low: f32 = 1.0 - smoothstep(0.45, 0.75, dot(sun, up));
    let first: vec3f = rainbow((angle - 0.69) / 0.055);
    let second: vec3f = rainbow((0.955 - angle) / 0.075) * 0.35;
    let inside: f32 = (1.0 - smoothstep(0.55, 0.71, angle)) * 0.05;
    return (first + second + vec3f(inside)) * (0.3 * low);
  }
  if (kind > 0.5 && kind < 1.5) {
    let angle: f32 = acos(clamp(mu, -1.0, 1.0));
    let ring: f32 = smoothstep(0.372, 0.386, angle) * exp(-max(angle - 0.386, 0.0) * 26.0);
    // Mock suns sit on the ring at the height of the sun.
    let level: f32 = dot(rd, up) - dot(sun, up);
    let dog: f32 = exp(-level * level * 1500.0 - (angle - 0.395) * (angle - 0.395) * 1800.0);
    return (vec3f(1.0, 0.86, 0.7) * (ring * 0.14) + vec3f(1.0, 0.8, 0.55) * (dog * 0.8)) * sunUp;
  }
  return vec3f(0.0);
}

struct Mote {
  velocity: vec3f,
  size: f32,
  wander: f32,
  stretch: f32,
  glow: f32,
}

// How each kind of particle moves (metres per second: east, up, north).
// Kinds as in DRIFTS (world/biomes.ts), counted from 1.
fn moteOf(kind: i32, h: f32) -> Mote {
  var m: Mote;
  m.velocity = vec3f(0.7, -1.2 - h * 0.7, 0.3);
  m.size = 0.02 + h * 0.018;
  m.wander = 0.5;
  m.stretch = 0.0;
  m.glow = 0.0;
  if (kind == 2) {
    m.velocity = vec3f(1.6, -13.0 - h * 3.0, 0.7);
    m.size = 0.006;
    m.wander = 0.0;
    m.stretch = 0.42;
  } else if (kind == 3) {
    m.velocity = vec3f(0.8, 1.1 + h, 0.2);
    m.size = 0.016 + h * 0.02;
    m.wander = 0.9;
    m.glow = 1.0;
  } else if (kind == 4) {
    m.velocity = vec3f(0.3, 0.08, 0.12);
    m.size = 0.02 + h * 0.03;
    m.wander = 0.7;
  } else if (kind == 5) {
    m.velocity = vec3f(6.5, 0.0, 2.0);
    m.size = 0.014 + h * 0.014;
    m.wander = 0.35;
    m.stretch = 0.12;
  } else if (kind == 6) {
    m.velocity = vec3f(1.3, -0.75, 0.5);
    m.size = 0.05 + h * 0.035;
    m.wander = 0.9;
  } else if (kind == 7) {
    m.velocity = vec3f(0.0);
    m.size = 0.03 + h * 0.02;
    m.wander = 1.6;
    m.glow = 1.0;
  }
  return m;
}
