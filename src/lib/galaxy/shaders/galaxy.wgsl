// The galaxy: a baked 3D emission/extinction field (stored as a 2D atlas of
// horizontal slices so WebGL2 can sample it), integrated per pixel together
// with an analytic stellar bulge. Requires: common.wgsl, `galaxy` uniforms.

// The atlas stores `volume.y` horizontal slices of `volume.x` × `volume.z`
// texels, `volume.w` slices per atlas row.
fn atlasUv(xz: vec2f, slice: f32) -> vec2f {
  let tile: vec2f = galaxy.volume.xz;
  let cols: f32 = galaxy.volume.w;
  let row: f32 = floor(slice / cols);
  let col: f32 = slice - row * cols;
  let inTile: vec2f = clamp(xz * tile, vec2f(0.5), tile - vec2f(0.5));
  return (vec2f(col, row) * tile + inTile) / galaxy.atlas.xy;
}

fn sampleVolume(p: vec3f) -> vec4f {
  let uvw: vec3f = p / (GALAXY_BOUNDS * 2.0) + vec3f(0.5);
  let s: f32 = clamp(uvw.y * galaxy.volume.y - 0.5, 0.0, galaxy.volume.y - 1.0);
  let s0: f32 = floor(s);
  let s1: f32 = min(s0 + 1.0, galaxy.volume.y - 1.0);
  let a: vec4f = textureSampleLevel(volumeTex, linearSampler, atlasUv(uvw.xz, s0), 0.0);
  let b: vec4f = textureSampleLevel(volumeTex, linearSampler, atlasUv(uvw.xz, s1), 0.0);
  return mix(a, b, s - s0);
}

// The nearest slice only: enough for the soft shadows dust casts on stars.
fn sampleSlice(p: vec3f) -> vec4f {
  let uvw: vec3f = p / (GALAXY_BOUNDS * 2.0) + vec3f(0.5);
  let slice: f32 = clamp(floor(uvw.y * galaxy.volume.y), 0.0, galaxy.volume.y - 1.0);
  return textureSampleLevel(volumeTex, linearSampler, atlasUv(uvw.xz, slice), 0.0);
}

fn erfApprox(x: f32) -> f32 {
  let t: f32 = 1.0 / (1.0 + 0.3275911 * abs(x));
  let k: f32 = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign(x) * (1.0 - k * exp(-x * x));
}

// The bulge: three nested Gaussians, whose light along a ray has a closed
// form. For each (x, y, z): how sharp it is along this ray, where the ray
// passes closest, and how much light lies along half of it.
struct CoreRay {
  sharp: vec3f,
  near: vec3f,
  light: vec3f,
}

fn coreRay(ro: vec3f, rd: vec3f) -> CoreRay {
  let th: f32 = galaxy.detail.z;
  var ray: CoreRay;
  for (var i: i32 = 0; i < 3; i = i + 1) {
    let sigma: vec3f = select(select(vec3f(2.7, 1.25 * th, 2.7), vec3f(1.20, 0.85 * th, 1.20), i == 1), vec3f(0.44, 0.36 * th, 0.44), i == 0);
    let o: vec3f = ro / sigma;
    let d: vec3f = rd / sigma;
    let a: f32 = dot(d, d);
    let b: f32 = dot(o, d);
    ray.sharp[i] = sqrt(a);
    ray.near[i] = -b / a;
    ray.light[i] = exp(-max(0.0, dot(o, o) - b * b / a)) * 0.886226925 / sqrt(a);
  }
  return ray;
}

// Light of the bulge along the ray as far as `t`, up to a constant: only
// differences mean anything.
fn coreUpTo(ray: CoreRay, t: f32) -> vec3f {
  let x: vec3f = ray.sharp * (vec3f(t) - ray.near);
  let each: vec3f = ray.light * vec3f(erfApprox(x.x), erfApprox(x.y), erfApprox(x.z));
  return vec3f(2.3, 1.5, 0.76) * (each.x * 4.4) + vec3f(1.6, 0.94, 0.43) * (each.y * 0.95) + vec3f(1.1, 0.73, 0.42) * (each.z * 0.070);
}

// Offsets for the first step of neighbouring rays: a 4×4 pattern in which any
// 2×2 pixels hold four evenly spaced ones. Averaged over 4×4 pixels (by
// galaxySettleProgram and volumeAtScreen) it equals sixteen times the steps.
// It never changes: random offsets would leave grain, and new ones each frame
// a hiss like an old TV's.
fn rayOffset(pixel: vec2f) -> f32 {
  let p: vec2i = vec2i(pixel);
  let x: i32 = p.x & 3;
  let y: i32 = p.y & 3;
  let fine: i32 = ((x ^ y) & 1) * 2 + (y & 1);
  let coarse: i32 = (((x ^ y) >> 1u) & 1) * 2 + ((y >> 1u) & 1);
  return (f32(fine * 4 + coarse) + 0.5) / 16.0;
}

// ─── The sky behind the galaxy ─────────────────────────────────────────────

// The deep sky turns slowly about a tilted axis (its angle is adapt.z), so the
// background drifts behind the spinning disk instead of standing still.
const SKY_AXIS: vec3f = vec3f(0.188, 0.972, 0.141);

fn skyFromWorld(rd: vec3f) -> vec3f {
  return rotateAxis(rd, SKY_AXIS, -galaxy.adapt.z);
}

fn worldFromSky(p: vec3f) -> vec3f {
  return rotateAxis(p, SKY_AXIS, galaxy.adapt.z);
}

// ─── A disk that does not turn like a picture ──────────────────────────────

// The disk's material turns a little more or less than the disk as a whole:
// the arms slowly wind and unwind (the core leads, then lags) and one side of
// the disk runs a few degrees ahead of the other, a lead that travels round.
// Bounded on purpose: true differential rotation would wind the arms into
// rings within minutes. It follows the disk's own angle, so it stops with the
// spin. twistShape() is per frame; armTwist() is the extra turn at a point.
fn twistShape() -> vec3f {
  let spin: f32 = galaxy.detail.y;
  let psi: f32 = spin * 4.0 + 1.0;
  return vec3f(0.22 * sin(spin * 7.0), cos(psi), sin(psi));
}

fn armTwist(xz: vec2f, shape: vec3f) -> f32 {
  let r: f32 = length(xz);
  // 0 at mid-disk (r = 6), about -0.66 at the core and +0.34 at the rim.
  let wind: f32 = (log(1.0 + r / 1.4) - 1.665) * 0.483 * shape.x;
  // sin(phi - psi) without atan2.
  let lead: f32 = (xz.y * shape.y - xz.x * shape.z) / max(r, 0.001);
  return wind + 0.06 * smoothstep(1.5, 9.0, r) * lead;
}

// What dust of optical depth `depth` lets through: it reddens as it dims.
const DUST_TINT: vec3f = vec3f(0.70, 1.04, 1.42);

fn dustVeil(depth: f32) -> vec3f {
  return exp(-DUST_TINT * depth);
}

// Gas and bulge light along a ray in galaxy space (rgb), and the dust it
// crosses (a: optical depth, before the per-colour extinction below). It is
// smooth, so it is drawn at reduced resolution; see skyComposite.
fn renderVolume(eye: vec3f, rdWorld: vec3f, pixel: vec2f) -> vec4f {
  let ro: vec3f = rotateY(eye, -galaxy.detail.y);
  let rd: vec3f = rotateY(rdWorld, -galaxy.detail.y);
  let bounds: vec3f = vec3f(GALAXY_BOUNDS.x, GALAXY_BOUNDS.y * galaxy.detail.z, GALAXY_BOUNDS.z);
  let inv: vec3f = vec3f(1.0) / (rd + vec3f(0.000001));
  let a: vec3f = (-bounds - ro) * inv;
  let b: vec3f = (bounds - ro) * inv;
  let nearV: vec3f = min(a, b);
  let farV: vec3f = max(a, b);
  let start: f32 = max(0.0, max(nearV.x, max(nearV.y, nearV.z)));
  let end: f32 = min(farV.x, min(farV.y, farV.z));
  let core: CoreRay = coreRay(ro, rd);
  var passed: vec3f = coreUpTo(core, 0.0);
  let whole: vec3f = coreUpTo(core, 1000.0);
  if (end <= start) {
    return vec4f(whole - passed, 0.0);
  }
  let steps: f32 = galaxy.detail.x;
  let dt: f32 = (end - start) / steps;
  let offset: f32 = rayOffset(pixel);
  var depth: f32 = 0.0;
  let before: vec3f = coreUpTo(core, start);
  var color: vec3f = before - passed;
  passed = before;
  let squash: vec3f = vec3f(1.0, 1.0 / galaxy.detail.z, 1.0);
  let shape: vec3f = twistShape();
  for (var i: i32 = 0; i < 160; i = i + 1) {
    if (f32(i) >= steps) {
      break;
    }
    let p: vec3f = ro + rd * (start + dt * (f32(i) + offset));
    let gas: vec4f = sampleVolume(rotateY(p, -armTwist(p.xz, shape)) * squash);
    let dust: f32 = gas.a * galaxy.look.w;
    let extinction: vec3f = DUST_TINT * dust + vec3f(0.0001);
    let core1: vec3f = coreUpTo(core, start + dt * f32(i + 1));
    let emission: vec3f = gas.rgb * galaxy.look.z * 2.8 + (core1 - passed) / dt;
    passed = core1;
    // Analytic per-step integration keeps brightness stable across step counts.
    color = color + dustVeil(depth) * emission * (vec3f(1.0) - exp(-extinction * dt)) / extinction;
    depth = depth + dust * dt;
  }
  return vec4f(color + max(whole - passed, vec3f(0.0)) * dustVeil(depth), depth);
}
