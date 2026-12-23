import type { PipelineDesc, VertexBufferLayout } from '../gpu/backend';
import { CascadeBlock, FloraDrawBlock, FloraPlaceBlock, PlanetBlock } from './blocks';
import COMMON from '../shaders/common.wgsl?raw';
import NOISE from '../shaders/noise.wgsl?raw';
import PLANET from '../shaders/planet.wgsl?raw';
import ATMOSPHERE from '../shaders/atmosphere.wgsl?raw';
import SURFACE from '../shaders/surface.wgsl?raw';
import TERRAIN from '../shaders/terrain.wgsl?raw';
import FLORA from '../shaders/flora.wgsl?raw';

const LIB = `${COMMON}\n${NOISE}\n${PLANET}\n${ATMOSPHERE}\n${SURFACE}\n${TERRAIN}\n${FLORA}`;

/**
 * One quad per chunk covers its tile of the placement atlas; each texel
 * decides one plant. Places are relative to the middle of the chunk, not to
 * the eye, so a chunk is placed only once.
 */
export const floraPlacementProgram = (): PipelineDesc => ({
  label: 'flora placement',
  code: `${LIB}
fn vs(vsIn: VertexIn) -> Varyings {
  var o: Varyings;
  var corners: array<vec2f, 6> = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let job: i32 = i32(vsIn.instanceIndex);
  let texel: vec2f = fl.tile[job].xy + corners[vsIn.vertexIndex] * fl.params.w;
  o.position = vec4f(uvToNdc(texel / fl.params.x), 0.0, 1.0);
  o.job = f32(job);
  return o;
}
fn fs(fsIn: Varyings) -> FragOut {
  var o: FragOut;
  let job: i32 = i32(fsIn.job + 0.5);
  let a: vec4f = fl.tile[job];
  let b: vec4f = fl.cell[job];
  let c: vec4f = fl.origin[job];
  let middle: f32 = fl.params.w * 0.5;
  let cell: vec2f = floor(fsIn.position.xy) - a.xy;
  let iu: f32 = b.x + cell.x;
  let iv: f32 = b.y + cell.y;
  let kind: i32 = i32(a.z);
  let jitter: vec4f = floraHash(iu, iv, f32(kind + 7) + b.w * 101.0);
  let stepUv: f32 = 2.0 / b.z;
  let u0: f32 = -1.0 + (b.x + middle) * stepUv;
  let v0: f32 = -1.0 + (b.y + middle) * stepUv;
  let du: f32 = (cell.x - middle + jitter.x) * stepUv;
  let dv: f32 = (cell.y - middle + jitter.y) * stepUv;
  let face: i32 = i32(b.w);
  let delta: vec3f = dirDelta(face, u0, v0, du, dv, c.xyz, c.w);
  let n: vec3f = normalize(c.xyz + delta);
  let row: i32 = i32(pl.info.x);
  let planet: Planet = loadPlanet(row);
  let meters: f32 = planetTexel(row, 2).y * 100000.0;
  // The ground here and three metres off to two sides, for the slope: one
  // loop, so the whole terrain function is compiled into the shader once.
  let reach: f32 = 3.0 / meters;
  let side: vec3f = normalize(cross(n, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.9)));
  var fm: FloraMix;
  var grove: f32 = 0.0;
  var present: f32 = 0.0;
  var h: f32 = 0.0;
  var rise: vec2f = vec2f(0.0);
  for (var i: i32 = 0; i < 3; i = i + 1) {
    // Nothing grows here, or it does not mind a slope.
    if (i > 0 && (present < 0.5 || kind == 30)) {
      break;
    }
    var at: vec3f = n;
    if (i == 1) {
      at = normalize(n + side * reach);
    } else if (i == 2) {
      at = normalize(n + cross(n, side) * reach);
    }
    let ground: vec3f = terrainAt(row, planet, at, i32(fl.params.z));
    if (i > 0) {
      rise[i - 1] = ground.x;
      continue;
    }
    h = ground.x;
    fm = floraMix(row, planet, ground.yz, kind, kind < 0);
  // Plants grow in groves, thickets and meadows with clearings between them;
  // the mean density stays roughly what the biome asks for. FloraField.sow
  // knows this rule too, to leave out empty cells: change both together.
  var patchSize: f32 = 26.0;
  if (kind < 0) {
    patchSize = 16.0;
  } else if (isTreeKind(kind)) {
    patchSize = 75.0;
  } else if (isStone(kind)) {
    patchSize = 34.0;
  }
  let pm: vec3f = n * (meters / patchSize) + vec3f(f32(kind) * 17.3);
  let clump: f32 = gnoise(pm) + gnoise(pm * 2.7) * 0.35;
  grove = 0.18 + 1.55 * smoothstep(-0.32, 0.38, clump + (fm.density - 0.4) * 0.5);
  // The neighbouring face takes over at the edge of this one.
  present = select(0.0, 1.0, jitter.z < fm.density * grove && max(iu, iv) < b.z);
  if (pl.clip.w > 0.5 && h < 0.0) {
    present = 0.0;
  }
  }
  if (present > 0.5 && kind != 30) {
    // Nothing roots on a wall; what people built stood on level ground.
    let steep: f32 = length(rise - vec2f(h)) / reach;
    let limit: f32 = select(select(1.0, 1.5, isStone(kind)), 0.3, kind == 31 || kind == 32);
    present = select(0.0, 1.0, steep < limit * (0.8 + jitter.w * 0.4));
  }
  let rel: vec3f = c.xyz * h + delta * (1.0 + h);
  let size: f32 = mix(fm.scale.x, fm.scale.y, jitter.w) * (0.8 + 0.25 * min(grove, 1.0)) * present;
  o.color0 = vec4f(rel, size);
  // Every plant differs a little: some olive or sun-bleached, slightly muted
  // overall so whole forests do not read as one flat saturated green.
  let muted: vec3f = mix(vec3f(luminance(fm.tint)), fm.tint, 0.72);
  let varied: vec3f = mix(muted, muted * vec3f(1.18, 1.02, 0.66), floraHash(iu, iv, f32(kind) * 3.0 + 31.0).x * 0.7);
  o.color1 = vec4f(varied * (0.85 + jitter.w * 0.3), jitter.x * 6.2831853);
  return o;
}`,
  uniforms: [
    { name: 'pl', block: PlanetBlock },
    { name: 'fl', block: FloraPlaceBlock },
  ],
  textures: [{ name: 'planetTex', kind: 'unfilterable' }],
  varyings: [{ name: 'job', type: 'f32', flat: true }],
  outputs: [{ format: 'rgba32float' }, { format: 'rgba32float' }],
});

export const FLORA_MESH_LAYOUT: VertexBufferLayout = {
  stride: 32,
  step: 'vertex',
  attributes: [
    { name: 'pos', format: 'float32x3', offset: 0 },
    { name: 'nrm', format: 'float32x3', offset: 12 },
    { name: 'extra', format: 'float32x2', offset: 24 },
  ],
};

/** Which plants to draw: 256 × index of the chunk + cell (see FloraField). */
export const FLORA_SPOT_LAYOUT: VertexBufferLayout = {
  stride: 4,
  step: 'instance',
  attributes: [{ name: 'spot', format: 'float32', offset: 0 }],
};

/** Instance placement and wind, shared by the camera and shadow passes. */
const FLORA_CORE = /* wgsl */ `
struct FloraPoint {
  rel: vec3f,
  nrm: vec3f,
  info: vec4f,
  // rgb, and a number of its own for every plant (0..1).
  tint: vec4f,
  present: f32,
}
fn floraPoint(vsIn: VertexIn) -> FloraPoint {
  var t: FloraPoint;
  let index: i32 = i32(vsIn.spot + 0.5);
  let chunk: vec4f = draw.chunks[index / 256];
  let tile: i32 = i32(chunk.w * 0.5);
  let perRow: i32 = i32(draw.layer.w);
  let texel: vec2i = vec2i(tile % perRow, tile / perRow) * 16 + vec2i(index % 16, (index / 16) % 16);
  let stored: vec4f = textureLoad(placeA, texel, 0);
  let look: vec4f = textureLoad(placeB, texel, 0);
  let at: vec3f = stored.xyz + chunk.xyz;
  let away: f32 = length(at);
  let own: f32 = fract(look.w * 43.17);
  // Nothing pops up: toward the reach the plants thin out one by one, each
  // of them shrinking into the ground at a distance of its own. A chunk that
  // came late grows up in the same way.
  let reach: f32 = draw.layer.y;
  let edge: f32 = reach * (0.6 + 0.26 * own);
  let grown: f32 = smoothstep(own * 0.5, own * 0.5 + 0.5, chunk.w - f32(tile) * 2.0);
  let place: vec4f = vec4f(at, stored.w * grown * (1.0 - smoothstep(edge, edge + reach * 0.14, away)));
  t.present = select(0.0, 1.0, place.w > 0.0001);
  let up: vec3f = normalize(pl.eye.xyz + place.xyz);
  let refAxis: vec3f = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(up.y) > 0.9);
  let east0: vec3f = normalize(cross(refAxis, up));
  let north0: vec3f = cross(up, east0);
  let ca: f32 = cos(look.w);
  let sa: f32 = sin(look.w);
  let east: vec3f = east0 * ca + north0 * sa;
  let north: vec3f = cross(up, east);
  let k: f32 = place.w / draw.layer.z;
  var local: vec3f = vsIn.pos;
  // Wind bends the upper parts; trees sway gently, grass a lot.
  let sway: f32 = vsIn.extra.y;
  let wind: f32 = windOffset(up, sway, look.w) * select(0.08, 0.22, draw.layer.x < 0.0);
  local = local + vec3f(wind, 0.0, wind * 0.4) * max(local.y, 0.0);
  t.rel = place.xyz + (east * local.x + up * local.y + north * local.z) * k;
  t.nrm = normalize(east * vsIn.nrm.x + up * vsIn.nrm.y + north * vsIn.nrm.z);
  t.info = vec4f(vsIn.extra.x, sway, draw.layer.x, clamp(vsIn.pos.y / 6.0, 0.0, 1.0));
  t.tint = vec4f(look.rgb, own);
  return t;
}`;

export const floraDrawProgram = (): PipelineDesc => ({
  label: 'flora',
  code: `diagnostic(off, derivative_uniformity);\n${LIB}\n${FLORA_CORE}
fn vs(vsIn: VertexIn) -> Varyings {
  var o: Varyings;
  let t: FloraPoint = floraPoint(vsIn);
  o.position = select(vec4f(2.0, 2.0, 2.0, 1.0), viewClip(t.rel), t.present > 0.5);
  o.rel = t.rel;
  o.nrm = t.nrm;
  o.info = t.info;
  o.tint = t.tint;
  return o;
}
fn fs(fsIn: Varyings) -> FragOut {
  var o: FragOut;
  let row: i32 = i32(pl.info.x);
  let air: Air = loadAir(row);
  let part: f32 = fsIn.info.x;
  // Rounded: interpolation may leave a whole number a hair short of itself.
  let kind: i32 = i32(fsIn.info.z + 0.5);
  let up: vec3f = normalize(pl.eye.xyz + fsIn.rel);
  let sun: vec3f = pl.sun0.xyz;
  let p: vec3f = pl.eye.xyz + fsIn.rel;
  var normal: vec3f = normalize(fsIn.nrm);
  let dist: f32 = length(fsIn.rel);
  let viewDir: vec3f = fsIn.rel / max(dist, 0.0000001);
  // Leaves are lit from the side the eye is on; grass (kind -1) always from above.
  if (dot(normal, viewDir) > 0.0 && part > 0.5 && part < 2.5 && fsIn.info.z > -0.5) {
    normal = -normal;
  }
  let sunLight: vec3f = pl.sun0Color.rgb * sunTransmittance(p, sun, air) * smoothstep(-0.03, 0.03, dot(up, sun));
  var sunLight1: vec3f = vec3f(0.0);
  if (pl.sun1.w > 0.0) {
    sunLight1 = pl.sun1Color.rgb * sunTransmittance(p, pl.sun1.xyz, air) * smoothstep(-0.03, 0.03, dot(up, pl.sun1.xyz));
  }
  let bounce: vec3f = (sunLight * max(dot(up, sun), 0.0) + sunLight1 * max(dot(up, pl.sun1.xyz), 0.0)) * 0.05;
  let ambient: vec3f = skyAmbient(up, sun, pl.sun0Color.rgb, air) + nightAmbient(up) + bounce;
  let grain: f32 = fsIn.tint.w;
  let tint: vec3f = fsIn.tint.rgb;
  var albedo: vec3f = tint;
  var emission: vec3f = vec3f(0.0);
  if (part < 0.5) {
    albedo = select(vec3f(0.17, 0.11, 0.07), tint * 0.55 + vec3f(0.06), isStone(kind));
  } else if (part < 1.5) {
    // Darker inside the crown, lighter at the tips, a little per-leaf noise.
    albedo = tint * (0.62 + 0.45 * fsIn.info.y) * (0.9 + grain * 0.2);
  } else if (part < 2.5) {
    albedo = select(vec3f(0.92, 0.9, 0.86), mix(tint, vec3f(1.0, 0.75, 0.88), 0.55), kind == 23 || kind == 25 || kind == 14);
    if (kind == 25) {
      albedo = mix(vec3f(0.95, 0.85, 0.2), mix(vec3f(0.85, 0.25, 0.4), vec3f(0.55, 0.45, 0.95), step(0.5, grain)), step(0.33, grain));
    }
  } else {
    // Bells and crystals carry far more glowing surface than a bud does; the
    // facets turned to the eye shine brightest.
    let broad: bool = kind == 15 || kind == 28 || kind == 34;
    let facing: f32 = abs(dot(normal, viewDir));
    let deep: vec3f = tint * tint / max(max(tint.r, max(tint.g, tint.b)), 0.05);
    emission = select(tint * 1.7, deep * (0.12 + 0.55 * facing * facing), broad);
    albedo = tint * 0.4;
  }
  let ndl: f32 = max(dot(normal, sun), 0.0);
  // Leaves let light through: backlit foliage glows softly.
  let translucency: f32 = select(0.0, pow(max(dot(viewDir, sun), 0.0), 3.0) * 0.6, part > 0.5 && part < 1.5);
  let ao: f32 = 0.5 + 0.5 * clamp(fsIn.info.w + fsIn.info.y * 0.5, 0.0, 1.0);
  let shade: f32 = sunShadow(fsIn.rel, normal);
  var color: vec3f = albedo * (sunLight * (ndl + translucency) * shade + sunLight1 * max(dot(normal, pl.sun1.xyz), 0.0) + ambient * ao);
  let darkness: f32 = 1.0 - smoothstep(0.0, 0.15, luminance(sunLight) * max(dot(up, sun), 0.0));
  color = color + emission * (0.2 + darkness * 0.8);
  if (kind == 16 || kind == 15) {
    let hv: vec3f = normalize(sun - viewDir);
    color = color + sunLight * shade * pow(max(dot(normal, hv), 0.0), 60.0) * 0.8;
  }
  o.color0 = vec4f(color, 1.0) * pl.handoff.x;
  o.color1 = vec4f(dist, 0.0, 0.0, 1.0);
  return o;
}`,
  uniforms: [
    { name: 'pl', block: PlanetBlock },
    { name: 'draw', block: FloraDrawBlock },
  ],
  textures: [
    { name: 'placeA', kind: 'unfilterable' },
    { name: 'placeB', kind: 'unfilterable' },
    { name: 'planetTex', kind: 'unfilterable' },
    { name: 'shadow0', kind: 'depth' },
    { name: 'shadow1', kind: 'depth' },
  ],
  vertexBuffers: [FLORA_MESH_LAYOUT, FLORA_SPOT_LAYOUT],
  varyings: [
    { name: 'rel', type: 'vec3f' },
    { name: 'nrm', type: 'vec3f' },
    { name: 'info', type: 'vec4f' },
    { name: 'tint', type: 'vec4f' },
  ],
  outputs: [{ format: 'rgba16float', blend: 'premultiplied' }, { format: 'rgba32float' }],
  depth: { write: true, compare: 'less' },
});

/** Flora depth from the sun (grass never casts). */
export const floraShadowProgram = (): PipelineDesc => ({
  label: 'flora shadow',
  code: `${LIB}\n${FLORA_CORE}
fn vs(vsIn: VertexIn) -> Varyings {
  var o: Varyings;
  let t: FloraPoint = floraPoint(vsIn);
  o.position = select(vec4f(2.0, 2.0, 2.0, 1.0), shadowClip(t.rel, i32(cascade.cascade.x)), t.present > 0.5);
  return o;
}`,
  uniforms: [
    { name: 'pl', block: PlanetBlock },
    { name: 'draw', block: FloraDrawBlock },
    { name: 'cascade', block: CascadeBlock },
  ],
  textures: [
    { name: 'placeA', kind: 'unfilterable' },
    { name: 'placeB', kind: 'unfilterable' },
  ],
  vertexBuffers: [FLORA_MESH_LAYOUT, FLORA_SPOT_LAYOUT],
  varyings: [],
  outputs: [],
  depth: { write: true, compare: 'less' },
});
