import type { PipelineDesc, VertexBufferLayout } from '../gpu/backend';
import { CascadeBlock, PlanetBlock } from './blocks';
import COMMON from '../shaders/common.wgsl?raw';
import NOISE from '../shaders/noise.wgsl?raw';
import PLANET from '../shaders/planet.wgsl?raw';
import ATMOSPHERE from '../shaders/atmosphere.wgsl?raw';
import SURFACE from '../shaders/surface.wgsl?raw';
import TERRAIN from '../shaders/terrain.wgsl?raw';
import WEATHER from '../shaders/weather.wgsl?raw';

const LIB = `${COMMON}\n${NOISE}\n${PLANET}\n${ATMOSPHERE}\n${SURFACE}\n${TERRAIN}`;
const planetUniform = [{ name: 'pl', block: PlanetBlock }];

export const BUILD_JOB_LAYOUT: VertexBufferLayout = {
  stride: 32,
  step: 'instance',
  attributes: [
    { name: 'job0', format: 'float32x4', offset: 0 },
    { name: 'job1', format: 'float32x4', offset: 16 },
  ],
};

/**
 * Writes one patch per instance into its atlas slot: height, temperature,
 * moisture — with a one-texel border so normals need no neighbour patches.
 */
export const patchBuildProgram = (): PipelineDesc => ({
  label: 'patch build',
  code: `${LIB}
fn vs(vsIn: VertexIn) -> Varyings {
  var o: Varyings;
  var corners: array<vec2f, 6> = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let slotSize: f32 = pl.info.z;
  let atlas: vec2f = pl.state.zw;
  let origin: vec2f = vsIn.job0.xy * slotSize;
  let texel: vec2f = origin + corners[vsIn.vertexIndex] * slotSize;
  o.position = vec4f(uvToNdc(texel / atlas), 0.0, 1.0);
  o.job0 = vsIn.job0;
  o.job1 = vsIn.job1;
  return o;
}
fn fs(fsIn: Varyings) -> FragOut {
  var o: FragOut;
  let slotSize: f32 = pl.info.z;
  let res: f32 = pl.info.y;
  let origin: vec2f = fsIn.job0.xy * slotSize;
  let local: vec2f = floor(fsIn.position.xy) - origin;
  let grid: vec2f = (local - vec2f(1.0)) / (res - 1.0);
  let level: f32 = fsIn.job0.w;
  let size: f32 = 2.0 / exp2(level);
  let u: f32 = -1.0 + (fsIn.job1.x + grid.x) * size;
  let v: f32 = -1.0 + (fsIn.job1.y + grid.y) * size;
  let n: vec3f = cubeDir(i32(fsIn.job0.z), u, v);
  let row: i32 = i32(fsIn.job1.z);
  let planet: Planet = loadPlanet(row);
  o.color0 = vec4f(terrainAt(row, planet, n, i32(fsIn.job1.w)), 1.0);
  return o;
}`,
  uniforms: planetUniform,
  textures: [{ name: 'planetTex', kind: 'unfilterable' }],
  vertexBuffers: [BUILD_JOB_LAYOUT],
  varyings: [
    { name: 'job0', type: 'vec4f', flat: true },
    { name: 'job1', type: 'vec4f', flat: true },
  ],
  outputs: [{ format: 'rgba32float' }],
});

export const GRID_LAYOUT: VertexBufferLayout = {
  stride: 12,
  step: 'vertex',
  attributes: [{ name: 'grid', format: 'float32x3', offset: 0 }],
};

export const PATCH_LAYOUT: VertexBufferLayout = {
  stride: 80,
  step: 'instance',
  attributes: [
    { name: 'inst0', format: 'float32x4', offset: 0 },
    { name: 'inst1', format: 'float32x4', offset: 16 },
    { name: 'inst2', format: 'float32x4', offset: 32 },
    { name: 'inst3', format: 'float32x4', offset: 48 },
    { name: 'inst4', format: 'float32x4', offset: 64 },
  ],
};

/** Vertex work shared by the camera pass and the shadow passes. */
const TERRAIN_CORE = /* wgsl */ `
struct TerrainPoint {
  // Where the point is drawn: on the ground, or below it along a skirt.
  place: vec3f,
  rel: vec3f,
  dir: vec3f,
  normal: vec3f,
  data: vec4f,
}
fn patchPoint(face: i32, uc: f32, vc: f32, du: f32, dv: f32, f: vec3f, L: f32, h: f32) -> vec3f {
  let d: vec3f = dirDelta(face, uc, vc, du, dv, f, L);
  return f * h + d * (1.0 + h);
}
fn terrainPoint(vsIn: VertexIn) -> TerrainPoint {
  var t: TerrainPoint;
  let res: f32 = pl.info.y;
  let slotSize: f32 = pl.info.z;
  let face: i32 = i32(vsIn.inst0.z);
  let i: i32 = i32(vsIn.grid.x);
  let j: i32 = i32(vsIn.grid.y);
  let base: vec2i = vec2i(vsIn.inst0.xy * slotSize) + vec2i(i + 1, j + 1);
  let data: vec4f = atlasTexel(base);
  let hl: f32 = atlasTexel(base - vec2i(1, 0)).x;
  let hr: f32 = atlasTexel(base + vec2i(1, 0)).x;
  let hd: f32 = atlasTexel(base - vec2i(0, 1)).x;
  let hu: f32 = atlasTexel(base + vec2i(0, 1)).x;
  let f: vec3f = vsIn.inst2.xyz;
  let L: f32 = vsIn.inst2.w;
  let hs: f32 = vsIn.inst3.w;
  let uc: f32 = vsIn.inst4.x;
  let vc: f32 = vsIn.inst4.y;
  let stepUv: f32 = 2.0 * hs / (res - 1.0);
  let du: f32 = -hs + f32(i) * stepUv;
  let dv: f32 = -hs + f32(j) * stepUv;
  let h: f32 = data.x;
  let water: bool = pl.clip.w > 0.5;
  var hv: f32 = h;
  if (water) {
    hv = max(h, 0.0);
  }
  let pl0: vec3f = patchPoint(face, uc, vc, du - stepUv, dv, f, L, select(hl, max(hl, 0.0), water));
  let pr0: vec3f = patchPoint(face, uc, vc, du + stepUv, dv, f, L, select(hr, max(hr, 0.0), water));
  let pd0: vec3f = patchPoint(face, uc, vc, du, dv - stepUv, f, L, select(hd, max(hd, 0.0), water));
  let pu0: vec3f = patchPoint(face, uc, vc, du, dv + stepUv, f, L, select(hu, max(hu, 0.0), water));
  t.dir = normalize(f + dirDelta(face, uc, vc, du, dv, f, L));
  var normal: vec3f = normalize(cross(pr0 - pl0, pu0 - pd0));
  if (dot(normal, t.dir) < 0.0) {
    normal = -normal;
  }
  // Curvature-based occlusion: valleys and creases darken a little.
  let spacing: f32 = length(pr0 - pl0) * 0.5;
  let crease: f32 = ((hl + hr + hd + hu) * 0.25 - h) / max(spacing, 0.0000001);
  let ao: f32 = clamp(1.0 - crease * 0.6, 0.6, 1.0);
  var drop: f32 = 0.0;
  if (vsIn.grid.z > 0.5) {
    // A skirt hides the crack beside a coarser neighbour. It hangs from the
    // edge but is shaded as the edge itself: shaded where it hangs it would
    // lie in the shadow of the ground above and dot the seams with black.
    // Deeper where the ground is steep: a coarser neighbour can be off by as
    // much as the height changes from one vertex to the next.
    let steep: f32 = max(max(abs(hl - h), abs(hr - h)), max(abs(hd - h), abs(hu - h)));
    drop = pl.clip.z * hs + steep;
  }
  t.rel = patchPoint(face, uc, vc, du, dv, f, L, hv) + vsIn.inst3.xyz;
  t.place = t.rel - t.dir * drop;
  t.normal = normal;
  t.data = vec4f(h, data.y, data.z, ao);
  return t;
}`;

export const terrainProgram = (): PipelineDesc => ({
  label: 'terrain',
  code: `diagnostic(off, derivative_uniformity);\n${LIB}\n${TERRAIN_CORE}
fn vs(vsIn: VertexIn) -> Varyings {
  var o: Varyings;
  let t: TerrainPoint = terrainPoint(vsIn);
  o.position = viewClip(t.place);
  o.n = t.dir;
  o.rel = t.rel;
  o.normal = t.normal;
  o.data = t.data;
  return o;
}
// Bump mapping without tangents (Mikkelsen): perturb N by a scalar height.
fn bump(normal: vec3f, p: vec3f, height: f32) -> vec3f {
  let px: vec3f = dpdxFine(p);
  let py: vec3f = dpdyFine(p);
  let r1: vec3f = cross(py, normal);
  let r2: vec3f = cross(normal, px);
  let det: f32 = dot(px, r1);
  let grad: vec3f = sign(det) * (dpdxFine(height) * r1 + dpdyFine(height) * r2);
  let bumped: vec3f = abs(det) * normal - grad;
  // Along a skirt both derivatives run the same way and leave only rounding.
  let solid: bool = det * det > 0.000001 * dot(px, px) * dot(py, py) && dot(bumped, bumped) > 0.0;
  return select(normal, normalize(bumped), solid);
}
fn fs(fsIn: Varyings) -> FragOut {
  var o: FragOut;
  let row: i32 = i32(pl.info.x);
  let planet: Planet = loadPlanet(row);
  let n: vec3f = normalize(fsIn.n);
  let climate: vec2f = fsIn.data.yz;
  let dist: f32 = length(fsIn.rel);
  let viewDir: vec3f = fsIn.rel / max(dist, 0.0000001);
  let air: Air = loadAir(row);
  let meters: f32 = planetTexel(row, 2).y * 100000.0;
  // Seas are drawn at sea level, so a triangle climbing a coastal cliff blends
  // a negative (sea floor) height up its face. Only what really lies at sea
  // level is liquid; the rest of the face is rock at its true height.
  let geomH: f32 = length(pl.eye.xyz + fsIn.rel) - 1.0;
  let wet: bool = planet.water > 0.5 && fsIn.data.x < 0.0;
  let h: f32 = select(fsIn.data.x, max(fsIn.data.x, geomH), wet && geomH > 0.6 / meters);
  let distM: f32 = dist * meters;
  let surfaceP: vec3f = n * (1.0 + max(h, 0.0));
  let sun: vec3f = pl.sun0.xyz;
  var sunLight: vec3f = pl.sun0Color.rgb * sunTransmittance(surfaceP, sun, air) * smoothstep(-0.03, 0.03, dot(n, sun));
  var sunLight1: vec3f = vec3f(0.0);
  if (pl.sun1.w > 0.0) {
    sunLight1 = pl.sun1Color.rgb * sunTransmittance(surfaceP, pl.sun1.xyz, air) * smoothstep(-0.03, 0.03, dot(n, pl.sun1.xyz));
  }
  // Clouds shade the ground where the sun ray crosses the cloud deck.
  if (pl.cloud.z > 0.01 && planet.giant < 0.5) {
    let up: f32 = max(dot(n, sun), 0.12);
    let crossing: vec3f = normalize(surfaceP + sun * (pl.cloud.y / up));
    let cover: f32 = cloudDensity(rotateY(crossing, pl.cloud.x), planet.offset, pl.cloud.z, 4);
    sunLight = sunLight * (1.0 - cover * 0.7);
  }
  let night: vec3f = nightAmbient(n);
  // Sky light plus light bounced off the surrounding sunlit ground, which
  // keeps shadows readable on airless worlds.
  let bounce: vec3f = (sunLight * max(dot(n, sun), 0.0) + sunLight1 * max(dot(n, pl.sun1.xyz), 0.0)) * 0.05;
  let sky: vec3f = skyAmbient(n, sun, pl.sun0Color.rgb, air);
  let ambient: vec3f = sky + night + bounce;
  var color: vec3f = vec3f(0.0);
  if (planet.giant > 0.5) {
    // A giant has no ground: this is the top of its cloud deck. Planet-scale
    // bands set the colour; billows a few hundred metres to kilometres
    // across give it texture, fading with the pixel footprint.
    let footprintM: f32 = dist * meters * 2.0 * pl.eye.w / pl.viewport.y;
    let pm: vec3f = n * meters;
    let drift: vec3f = vec3f(pl.viewport.z * 4.0, 0.0, 0.0);
    let shares: vec2f = vec2f(1.0) - smoothstep(vec2f(300.0, 30.0), vec2f(900.0, 90.0), vec2f(footprintM));
    var puffs: vec2f = vec2f(0.0);
    for (var i: i32 = 0; i < 2; i = i + 1) {
      puffs[i] = fbm((pm + drift) * select(0.006, 0.0006, i == 0), 4 - i) * shares[i];
    }
    let billow: f32 = puffs.x;
    let tuft: f32 = puffs.y;
    var albedo: vec3f = gasColor(row, planet, n, pl.viewport.z);
    albedo = albedo * (0.82 + billow * 0.35 + tuft * 0.12);
    var normal: vec3f = normalize(fsIn.normal);
    normal = bump(normal, fsIn.rel, (billow * 40.0 + tuft * 6.0) / meters);
    // Clouds scatter light through themselves: a soft, wrapped falloff.
    let wrap: f32 = clamp((dot(normal, sun) + 0.4) / 1.4, 0.0, 1.0);
    let wrap1: f32 = clamp((dot(normal, pl.sun1.xyz) + 0.4) / 1.4, 0.0, 1.0);
    color = albedo * ((sunLight * wrap + sunLight1 * wrap1) * 0.9 + ambient * 1.6);
  } else if (h < 0.0 && wet) {
    let shade: f32 = sunShadow(fsIn.rel, n);
    color = shadeLiquid(row, planet, n, h, viewDir, dist, sun, (sunLight + sunLight1) * (0.35 + 0.65 * shade), ambient, sky, air);
  } else {
    // Three scales of variation: fields (≈200 m), patches (≈20 m), grain (≈1.5 m).
    // Each scale fades out before its wavelength drops under two pixels, so
    // the ground does not shimmer into moiré rings from altitude.
    // Measured at the point itself, height included, so cliffs are not streaked.
    let at: vec3f = n * (1.0 + h);
    let pm: vec3f = at * meters;
    let footprintM: f32 = distM * 2.0 * pl.eye.w / pl.viewport.y;
    let broadOctaves: i32 = select(3, 2, footprintM > 12.0);
    let broad: f32 = fbm(at * 900.0 + planet.offset, broadOctaves) * (1.0 - smoothstep(40.0, 120.0, footprintM));
    // Patches, grain and the warp of the strata: one loop, one copy of noise.
    let grains: vec3f = vec3f(0.05, 0.65, 0.004);
    var taps: vec3f = vec3f(0.0);
    for (var i: i32 = 0; i < 3; i = i + 1) {
      taps[i] = gnoise(pm * grains[i]);
    }
    let meso: f32 = taps.x * (1.0 - smoothstep(4.0, 12.0, footprintM));
    let near: f32 = exp(-distM * 0.012);
    let micro: f32 = taps.y * near;
    let detail: f32 = broad + meso * 0.35 + micro * 0.2;
    let slope: f32 = clamp(1.0 - dot(fsIn.normal, n), 0.0, 1.0) * 4.0;
    let spread: vec2f = vec2f(length(fwidth(n)), length(fwidth(n * (1.0 + h))));
    let m: Material = surfaceMaterial(row, planet, n, h, slope, climate, detail, spread);
    var albedo: vec3f = m.albedo;
    // Exposed rock shows sedimentary strata: warped horizontal layers a few
    // metres thick, each with its own tone, separated by darker seams.
    let strataH: f32 = h * meters + taps.z * 14.0 + broad * 9.0;
    let rocky: f32 = smoothstep(0.32, 0.62, slope + detail * 0.08) * (1.0 - m.snow);
    // Thick formations (≈45 m) stay readable from kilometres away; their
    // colours blend over a few metres instead of meeting at a ruled line.
    let coarse: f32 = strataH / 45.0;
    let coarseAa: f32 = 1.0 - smoothstep(0.08, 0.3, fwidth(coarse));
    let coarseIndex: f32 = floor(coarse);
    let coarseTone: f32 = mix(hash21(vec2f(coarseIndex - 1.0, planet.offset.x)), hash21(vec2f(coarseIndex, planet.offset.x)), smoothstep(0.0, 0.14, fract(coarse)));
    var stratum: vec3f = mix(vec3f(0.8, 0.82, 0.86), vec3f(1.14, 1.0, 0.84), coarseTone);
    stratum = mix(vec3f(1.0), stratum, coarseAa);
    // Thin beds of uneven thickness (≈3–9 m) appear up close, each weathered
    // a little lighter toward its top.
    let bedBase: f32 = strataH / 5.5;
    let layer: f32 = bedBase + 0.4 * sin(bedBase * 2.39);
    let band: f32 = fract(layer);
    let fineAa: f32 = 1.0 - smoothstep(0.08, 0.3, fwidth(layer));
    let fineTone: f32 = hash21(vec2f(floor(layer), planet.offset.y));
    stratum = stratum * mix(1.0, (0.88 + fineTone * 0.22) * (0.88 + 0.14 * smoothstep(0.0, 0.9, band)), fineAa);
    albedo = albedo * mix(vec3f(1.0), stratum, rocky * 0.85);
    // Forests read as canopy from afar, where the instanced trees end.
    let top: vec3f = topBiomes(row, planet, climate);
    let forest: f32 = mix(canopyDensity(row, i32(top.y)), canopyDensity(row, i32(top.x)), top.z);
    let canopy: f32 = smoothstep(pl.handoff.y * 0.45, pl.handoff.y, distM) * forest * (1.0 - m.snow) * (1.0 - smoothstep(0.25, 0.6, slope / 4.0));
    albedo = mix(albedo, m.foliage * (0.45 + broad * 0.2), canopy * 0.85);
    // Grass reads brighter and greener close up, where the blades stand.
    albedo = mix(albedo, m.foliage * 0.8, m.grass * 0.35 * near);
    var normal: vec3f = normalize(fsIn.normal);
    // Cliffs span tall, thin triangles whose interpolated normals streak into
    // vertical ribs; shade them as facets instead, like the low-poly flora.
    // Near the horizon a triangle can be edge-on: no facet normal there (and
    // never a NaN, which bloom would smear into bright specks).
    let acrossX: vec3f = dpdx(fsIn.rel);
    let acrossY: vec3f = dpdy(fsIn.rel);
    let cr: vec3f = cross(acrossX, acrossY);
    let crLen: f32 = dot(cr, cr);
    let flatEnough: bool = crLen > max(1e-36, 0.000001 * dot(acrossX, acrossX) * dot(acrossY, acrossY));
    let facet0: vec3f = select(normal, cr * inverseSqrt(max(crLen, 1e-36)), flatEnough);
    let facet: vec3f = select(-facet0, facet0, dot(facet0, viewDir) < 0.0);
    let faceted: f32 = smoothstep(0.3, 0.6, 1.0 - dot(normal, n)) * (1.0 - smoothstep(600.0, 1200.0, distM));
    if (faceted > 0.0) {
      normal = normalize(mix(normal, facet, faceted));
    }
    let relief: f32 = (meso * 0.35 + micro * 0.12 * (1.0 - m.snow * 0.7)) / meters;
    normal = bump(normal, fsIn.rel, relief);
    let ndl: f32 = max(dot(normal, sun), 0.0);
    let ndl1: f32 = max(dot(normal, pl.sun1.xyz), 0.0);
    let shade: f32 = sunShadow(fsIn.rel, normalize(fsIn.normal));
    let ao: f32 = fsIn.data.w * (1.0 - canopy * 0.3);
    // Along a crest the ground turns from the sun within a single pixel. Lit
    // in full, those pixels would string white dots along the ridge: give
    // them about the average of both sides.
    let turning: f32 = 1.0 - 0.75 * smoothstep(0.2, 0.7, length(fwidth(fsIn.normal)));
    let diffuse: vec3f = (sunLight * ndl + sunLight1 * ndl1) * (shade * turning) + ambient * ao * (0.65 + 0.35 * dot(normal, n));
    color = albedo * diffuse;
    if (m.roughness < 0.5) {
      let hv: vec3f = normalize(sun - viewDir);
      color = color + sunLight * shade * pow(max(dot(normal, hv), 0.0), 80.0) * (1.0 - m.roughness) * 0.6;
    }
    // Eyes used to the dark see the glow: it comes up slowly with the dusk.
    let darkness: f32 = 1.0 - smoothstep(-0.22, 0.16, dot(n, sun));
    color = color + m.emission * (0.22 + darkness * 0.33);
  }
  // Premultiplied over the orbital sphere, which shows through while the
  // view hands over between the two renderers.
  o.color0 = vec4f(color, 1.0) * pl.handoff.x;
  o.color1 = vec4f(dist, 0.0, 0.0, 1.0);
  return o;
}`,
  uniforms: planetUniform,
  textures: [
    { name: 'atlasTex', kind: 'unfilterable' },
    { name: 'planetTex', kind: 'unfilterable' },
    { name: 'shadow0', kind: 'depth' },
    { name: 'shadow1', kind: 'depth' },
  ],
  vertexBuffers: [GRID_LAYOUT, PATCH_LAYOUT],
  varyings: [
    { name: 'n', type: 'vec3f' },
    { name: 'rel', type: 'vec3f' },
    { name: 'normal', type: 'vec3f' },
    { name: 'data', type: 'vec4f' },
  ],
  outputs: [{ format: 'rgba16float', blend: 'premultiplied' }, { format: 'rgba32float' }],
  depth: { write: true, compare: 'less' },
});

/** Terrain depth from the sun, for one shadow cascade. */
export const terrainShadowProgram = (): PipelineDesc => ({
  label: 'terrain shadow',
  code: `${LIB}\n${TERRAIN_CORE}
fn vs(vsIn: VertexIn) -> Varyings {
  var o: Varyings;
  let t: TerrainPoint = terrainPoint(vsIn);
  o.position = shadowClip(t.place, i32(cascade.cascade.x));
  return o;
}`,
  uniforms: [...planetUniform, { name: 'cascade', block: CascadeBlock }],
  textures: [
    { name: 'atlasTex', kind: 'unfilterable' },
    { name: 'planetTex', kind: 'unfilterable' },
  ],
  vertexBuffers: [GRID_LAYOUT, PATCH_LAYOUT],
  varyings: [],
  outputs: [],
  depth: { write: true, compare: 'less' },
});

/**
 * Aerial perspective, sky and clouds for the planet the camera is on:
 * attenuates whatever the scene drew and adds the scattered light.
 */
export const atmosphereProgram = (): PipelineDesc => ({
  label: 'atmosphere',
  code: `${LIB}
${WEATHER}
fn vs(vsIn: VertexIn) -> Varyings {
  var o: Varyings;
  let p: vec2f = fullscreenPosition(vsIn.vertexIndex);
  o.position = vec4f(p, 0.0, 1.0);
  o.ndc = p;
  return o;
}
fn cloudSample(row: i32, planet: Planet, p: vec3f, rd: vec3f, sun: vec3f, sunColor: vec3f, air: Air, ambient: vec3f) -> vec4f {
  let n: vec3f = normalize(p);
  let cover: f32 = pl.cloud.z;
  let density: f32 = cloudDensity(rotateY(n, pl.cloud.x), planet.offset, cover, 6);
  if (density <= 0.001) {
    return vec4f(0.0);
  }
  let light: vec3f = sunColor * sunTransmittance(p, sun, air) * smoothstep(-0.08, 0.05, dot(n, sun));
  let mu: f32 = dot(rd, sun);
  let silver: f32 = pow(max(mu, 0.0), 12.0) * (1.0 - density) * 1.4;
  let thickness: f32 = 0.55 + 0.45 * (1.0 - density);
  let tint: vec3f = planetTexel(row, 7).rgb;
  let lit: vec3f = tint * (light * (thickness * 0.85 + silver) + ambient * 1.5);
  return vec4f(lit * density, min(density * 1.15, 1.0));
}
fn fs(fsIn: Varyings) -> FragOut {
  var o: FragOut;
  let coord: vec2i = vec2i(floor(fsIn.position.xy));
  let scene: vec3f = textureLoad(sceneTex, coord, 0).rgb;
  let stored: vec4f = textureLoad(distTex, coord, 0);
  let rd: vec3f = cameraRay(fsIn.ndc, pl.forward.xyz, pl.right.xyz, pl.up.xyz, pl.eye.w, pl.viewport.w);
  let ro: vec3f = pl.eye.xyz;
  let tMax: f32 = select(1000000.0, stored.x, stored.w > 0.5);
  let row: i32 = i32(pl.info.x);
  let planet: Planet = loadPlanet(row);
  let air: Air = loadAir(row);
  let sun: vec3f = pl.sun0.xyz;
  // sun0Color.w scales the scattered light: 1 near the ground, easing to the
  // orbital view's balance with altitude so the hand-off matches.
  let airGain: f32 = pl.sun0Color.w;
  let sunColor: vec3f = pl.sun0Color.rgb * airGain;
  var sunColor1: vec3f = vec3f(0.0);
  if (pl.sun1.w > 0.0) {
    sunColor1 = pl.sun1Color.rgb * airGain;
  }
  let steps: i32 = select(12, 16, pl.state.x < 0.05);
  var color: vec3f = scene;
  // Cloud deck: find where this ray crosses it before hitting the ground.
  var cloud: vec4f = vec4f(0.0);
  var tc: f32 = -1.0;
  if (pl.cloud.z > 0.01 && planet.giant < 0.5) {
    let shell: vec2f = sphereHit(ro, rd, 1.0 + pl.cloud.y);
    if (shell.y > 0.0) {
      tc = select(shell.x, shell.y, shell.x < 0.0);
      if (tc > 0.0 && tc < tMax) {
        let ambient: vec3f = skyAmbient(normalize(ro + rd * tc), sun, sunColor, air);
        cloud = cloudSample(row, planet, ro + rd * tc, rd, sun, sunColor, air, ambient);
      } else {
        tc = -1.0;
      }
    }
  }
  if (cloud.a > 0.001) {
    let near: Scatter = scatterAlong(ro, rd, tc, air, sun, sunColor, pl.sun1.xyz, sunColor1, steps / 2);
    let far: Scatter = scatterAlong(ro + rd * tc, rd, tMax - tc, air, sun, sunColor, pl.sun1.xyz, sunColor1, steps / 2);
    let behind: vec3f = scene * far.transmittance + far.light;
    color = near.light + near.transmittance * (cloud.rgb + behind * (1.0 - cloud.a));
  } else {
    let sc: Scatter = scatterAlong(ro, rd, tMax, air, sun, sunColor, pl.sun1.xyz, sunColor1, steps);
    color = scene * sc.transmittance + sc.light;
  }
  // Distant ground takes on the colours of the dusk behind it.
  let zenith: vec3f = normalize(ro);
  let reach: f32 = select(1.0, smoothstep(0.004, 0.09, stored.x) * 0.5, stored.w > 0.5);
  color = color + afterglow(rd, zenith, sun, sunColor, air) * (reach * (1.0 - 0.5 * cloud.a) * (1.0 - smoothstep(air.height * 0.5, air.height * 1.6, pl.state.x)));
  // The night sky's own lights and the day's bows and halos; the ground and
  // the clouds hide them.
  let up: vec3f = normalize(ro);
  let aloft: f32 = 1.0 - smoothstep(0.02, 0.06, pl.state.x);
  if (planet.giant < 0.5 && air.density > 0.0 && aloft > 0.0 && dot(rd, up) > -0.05) {
    let open: f32 = select(1.0 - cloud.a, 0.0, stored.w > 0.5) * aloft;
    let night: f32 = 1.0 - smoothstep(0.05, 0.5, pl.state.y);
    if (night > 0.0 && open > 0.0) {
      color = color + meteors(rd, up) * (night * open);
      if (pl.aurora.w > 0.0) {
        let dither: f32 = fract(52.9829189 * fract(dot(fsIn.position.xy, vec2f(0.06711056, 0.00583715))));
        color = color + auroraAbove(ro, rd, dither) * (night * open);
      }
    }
    if (pl.weather.y > 0.0 && pl.state.y > 0.0) {
      // A bow hangs in front of far hills as well, never of near ground.
      let deep: f32 = select(1.0, smoothstep(0.004, 0.02, stored.x), stored.w > 0.5);
      let shine: vec3f = sunColor * sunTransmittance(ro, sun, air);
      color = color + skyOptics(rd, sun, up) * shine * (pl.weather.y * deep * aloft);
    }
  }
  // Mid hand-off the scene already holds the orbital sphere with its own air.
  // Alpha marks what must stay crisp (see weather below).
  o.color0 = vec4f(mix(scene, color, pl.handoff.x), 0.0);
  return o;
}`,
  uniforms: planetUniform,
  textures: [
    { name: 'sceneTex', kind: 'unfilterable' },
    { name: 'distTex', kind: 'unfilterable' },
    { name: 'planetTex', kind: 'unfilterable' },
  ],
  varyings: [{ name: 'ndc', type: 'vec2f' }],
  outputs: [{ format: 'rgba16float' }],
});

/** Snow, rain, embers, spores… round the camera, over the finished air. */
export const weatherProgram = (): PipelineDesc => ({
  label: 'weather',
  code: `${LIB}
${WEATHER}
fn vs(vsIn: VertexIn) -> Varyings {
  var o: Varyings;
  let id: u32 = u32(vsIn.instanceIndex);
  let h: vec4f = vec4f(rand01(id * 4u + 11u), rand01(id * 4u + 12u), rand01(id * 4u + 13u), rand01(id * 4u + 14u));
  let kind: i32 = i32(pl.weather.x + 0.5);
  let side: f32 = pl.weather.z;
  let time: f32 = pl.viewport.z;
  let m: Mote = moteOf(kind, h.w);
  // Every particle repeats once per box; wrapped round the eye, the box
  // seems endless.
  let sway: vec3f = vec3f(sin(time * 0.9 + h.x * 40.0), sin(time * 0.7 + h.y * 40.0) * 0.4, cos(time * 0.8 + h.z * 40.0)) * m.wander;
  let q: vec3f = h.xyz * side + m.velocity * time + sway - pl.weatherEye.xyz;
  let p: vec3f = (fract(q / side) - vec3f(0.5)) * side;
  let up: vec3f = normalize(pl.eye.xyz);
  let world: vec3f = pl.weatherEast.xyz * p.x + up * p.y + pl.weatherNorth.xyz * p.z;
  let dist: f32 = max(length(world), 0.001);
  let edge: vec3f = abs(p) / side;
  // The faster the eye, the further off it still makes out a single speck.
  let fade: f32 = (1.0 - smoothstep(0.34, 0.5, max(edge.x, max(edge.y, edge.z)))) * smoothstep(1.0, 4.0, dist / (1.0 + pl.weatherFlow.w * 0.1));
  // Never thinner than two pixels: fainter instead.
  let pixel: f32 = dist * pl.eye.w * 2.0 / pl.viewport.y;
  let size: f32 = max(m.size, pixel);
  // In flight a particle crosses metres between two frames. Drawn as a dot it
  // would be a white pixel that flashes up once, so it is drawn as the eye or
  // a film would see it: smeared along its path and that much fainter.
  let passing: vec3f = m.velocity - pl.weatherFlow.xyz;
  let pace: f32 = length(passing);
  let smear: f32 = max(m.stretch, pace / 120.0);
  let corner: vec2f = vec2f(f32(vsIn.vertexIndex & 1u), f32((vsIn.vertexIndex >> 1u) & 1u)) * 2.0 - vec2f(1.0);
  var along: vec3f = pl.up.xyz;
  var across: vec3f = pl.right.xyz;
  var reach: f32 = size;
  var width: f32 = size;
  if (smear > size && pace > 0.001) {
    let v: vec3f = passing / pace;
    along = pl.weatherEast.xyz * v.x + up * v.y + pl.weatherNorth.xyz * v.z;
    // Coming straight at the eye it has no side to show.
    let side0: vec3f = cross(along, world);
    across = side0 / max(length(side0), 0.0001);
    reach = size + smear;
  } else if (kind == 6) {
    // Petals tumble.
    let spin: f32 = time * (1.5 + h.x * 2.0) + h.y * TAU;
    along = pl.up.xyz * cos(spin * 0.6) + pl.right.xyz * sin(spin * 0.6);
    across = pl.right.xyz * cos(spin * 0.6) - pl.up.xyz * sin(spin * 0.6);
    width = size * (0.25 + 0.75 * abs(sin(spin)));
    reach = size * 0.7;
  }
  let meters: f32 = pl.weatherColor.w;
  let rel: vec3f = (world + along * corner.y * reach + across * corner.x * width) / meters;
  o.position = select(vec4f(2.0, 2.0, 2.0, 1.0), viewClip(rel), dot(rel, pl.forward.xyz) > 0.0 && fade > 0.0);
  o.uv = corner;
  o.dist = dist / meters;
  let row: i32 = i32(pl.info.x);
  let air: Air = loadAir(row);
  let sun: vec3f = pl.sun0.xyz;
  let sunLight: vec3f = pl.sun0Color.rgb * sunTransmittance(pl.eye.xyz, sun, air) * smoothstep(-0.03, 0.03, dot(up, sun));
  let light: vec3f = sunLight * 0.42 + skyAmbient(up, sun, pl.sun0Color.rgb, air) + nightAmbient(up);
  let thin: f32 = min(m.size / size, 1.0);
  // As much light as the still particle gives, spread along the smear.
  let spread: f32 = select(thin, (m.size + m.stretch) / reach, reach > size + 0.0001);
  var strength: f32 = fade * thin * min(spread, 1.0);
  // On the wing only rain is left to see; the rest is for standing in.
  let calm: vec2f = select(vec2f(5.0, 26.0), vec2f(60.0, 220.0), kind == 2);
  strength = strength * (1.0 - smoothstep(calm.x, calm.y, pl.weatherFlow.w));
  if (kind == 2) {
    strength = strength * 0.3;
  } else if (kind == 1) {
    strength = strength * 0.75;
  } else if (kind == 4 || kind == 5) {
    // Pollen and dust let the view through.
    strength = strength * 0.5;
  }
  if (kind == 7) {
    // Each firefly keeps its own slow beat.
    strength = strength * smoothstep(0.1, 0.8, sin(time * (0.8 + h.x) + h.y * TAU));
  }
  // Full sunlight would burn every flake into a hard white disc.
  let soft: vec3f = light / (1.0 + max(light.x, max(light.y, light.z)) * 0.6);
  let shone: vec3f = pl.weatherColor.rgb * mix(soft, vec3f(2.6), m.glow);
  // Some alpha even where it only adds light: edge smoothing (post.wgsl) keeps
  // off marked pixels, it would turn every speck into a little cross.
  o.tint = vec4f(shone * strength, strength * max(1.0 - m.glow, 0.05));
  return o;
}
fn fs(fsIn: Varyings) -> FragOut {
  var o: FragOut;
  let stored: vec4f = textureLoad(distTex, vec2i(floor(fsIn.position.xy)), 0);
  let hidden: bool = stored.w > 0.5 && stored.x < fsIn.dist;
  let d: f32 = length(fsIn.uv);
  let disc: f32 = 1.0 - smoothstep(0.0, 1.0, d);
  let soft: f32 = select(disc, 0.0, hidden);
  o.color0 = fsIn.tint * (soft * pl.handoff.x);
  return o;
}`,
  uniforms: planetUniform,
  textures: [
    { name: 'distTex', kind: 'unfilterable' },
    { name: 'planetTex', kind: 'unfilterable' },
  ],
  varyings: [
    { name: 'uv', type: 'vec2f' },
    { name: 'dist', type: 'f32' },
    { name: 'tint', type: 'vec4f' },
  ],
  topology: 'triangle-strip',
  outputs: [{ format: 'rgba16float', blend: 'premultiplied' }],
});
