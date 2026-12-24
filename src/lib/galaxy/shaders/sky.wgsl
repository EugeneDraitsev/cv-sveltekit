// The gas of the deep sky, evaluated once into an octahedral map: domain-warped
// density, filaments, a second gas and dark dust. Every nebula (behind the
// galaxy, and the one each star system sits in) reads this one field with its
// own colours, so a rich sky costs a few texture samples instead of seven
// five-octave noises per pixel. Requires common.wgsl.

// Texels of wrapped-around border, so bilinear reads never cross the seam.
const SKY_BORDER: f32 = 2.0;

fn signNotZero(v: vec2f) -> vec2f {
  return vec2f(select(-1.0, 1.0, v.x >= 0.0), select(-1.0, 1.0, v.y >= 0.0));
}

// Unit direction <-> the square -1..1 (octahedral, +y at the centre).
fn octEncode(d: vec3f) -> vec2f {
  let p: vec2f = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  if (d.y >= 0.0) {
    return p;
  }
  return (vec2f(1.0) - abs(p.yx)) * signNotZero(p);
}

fn octDecode(e: vec2f) -> vec3f {
  let y: f32 = 1.0 - abs(e.x) - abs(e.y);
  var p: vec2f = e;
  if (y < 0.0) {
    p = (vec2f(1.0) - abs(e.yx)) * signNotZero(e);
  }
  return normalize(vec3f(p.x, y, p.y));
}

// Direction of a map texel; the border holds what lies across the seam.
fn skyTexelDirection(texel: vec2f, size: f32) -> vec3f {
  var e: vec2f = ((texel + vec2f(0.5)) / size * 2.0 - vec2f(1.0)) * (size / (size - 2.0 * SKY_BORDER));
  if (abs(e.x) > 1.0) {
    e = vec2f(sign(e.x) * (2.0 - abs(e.x)), -e.y);
  }
  if (abs(e.y) > 1.0) {
    e = vec2f(-e.x, sign(e.y) * (2.0 - abs(e.y)));
  }
  return octDecode(e);
}

// x: gas density, y: fine structure with filaments, z: second gas, w: soot.
fn skyFieldAt(rd: vec3f) -> vec4f {
  let warp: vec3f = vec3f(fbm3(rd * 3.0 + vec3f(1.3)), fbm3(rd * 3.0 + vec3f(7.1)), fbm3(rd * 3.0 + vec3f(4.7)));
  let q: vec3f = rd * 5.5 + warp * 1.6;
  let density: f32 = fbm3(q);
  let fine: f32 = fbm3(q * 4.0 + vec3f(2.0));
  // Shock fronts: thin bright sheets where a noise crosses its middle.
  let front: f32 = 1.0 - smoothstep(0.0, 0.16, abs(fbm3(q * 1.9 + warp + vec3f(13.7)) - 0.5));
  let second: f32 = fbm3(q * 1.7 + vec3f(9.2));
  let soot: f32 = fbm3(q * 1.6 + warp * 0.8 + vec3f(5.5));
  return vec4f(density, fine * 0.72 + front * front * 0.3, second, soot);
}
