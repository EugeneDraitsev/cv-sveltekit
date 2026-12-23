import { describe, expect, it } from 'vitest';
import type { PipelineDesc } from './backend';
import { buildGlsl, buildWgsl } from './shader';
import { squeezeShader, squeezeTemplates } from './squeeze';
import { wgslToGlsl } from './wgsl-glsl';
import * as space from '../engine/programs';
import * as planet from '../engine/planetPrograms';
import * as flora from '../engine/floraPrograms';

const PROGRAMS: PipelineDesc[] = [space, planet, flora].flatMap((module) =>
  Object.entries(module)
    .filter(([name, value]) => name.endsWith('Program') && typeof value === 'function')
    .map(([, make]) => (make as () => PipelineDesc)()),
);

/** Words GLSL ES 3.00 keeps for itself that WGSL would take as a name. */
const RESERVED = new Set(
  `active asm cast class common coherent dmat2 dmat3 dmat4 double dvec2 dvec3 dvec4 external filter
  fixed flat fvec2 fvec3 fvec4 goto half hvec2 hvec3 hvec4 in inline inout input interface invariant
  layout long namespace noinline noperspective out output packed partition patch precision public
  readonly resource restrict sample short sizeof smooth static subroutine superp template this
  typedef uniform union unsigned using varying volatile writeonly`.split(/\s+/),
);

describe('WGSL → GLSL translation', () => {
  it('rewrites declarations, signatures and built-ins', () => {
    const glsl = wgslToGlsl(
      `diagnostic(off, derivative_uniformity);
struct Hit { t: f32, n: vec3f, }
const LIMIT: f32 = 4.0;
fn shade(p: vec3f, k: i32) -> vec4f {
  let a: f32 = select(1.0, 2.0, k > 0);
  var c: vec3f = vec3f(a);
  let d: f32 = textureLoad(shadow0, vec2i(1, 2), 0);
  let e: vec4f = textureLoad(atlasTex, vec2i(0), 0);
  let pts: array<vec2f, 2> = array<vec2f, 2>(vec2f(0.0), vec2f(1.0));
  let bits: u32 = bitcast<u32>(a);
  return vec4f(c * dpdx(d) + e.rgb, atan2(pts[1].x, f32(bits)));
}`,
      { depthTextures: ['shadow0'] },
    );
    expect(glsl).not.toContain('diagnostic');
    expect(glsl).toContain('struct Hit {\n  float t;\n  vec3 n;\n};');
    expect(glsl).toContain('const float LIMIT = 4.0;');
    expect(glsl).toContain('vec4 shade(vec3 p, int k) {');
    expect(glsl).toContain('float a = ((k > 0) ? (2.0) : (1.0));');
    expect(glsl).toContain('vec3 c = vec3(a);');
    expect(glsl).toContain('texelFetch(shadow0, ivec2(1, 2), 0).r');
    expect(glsl).toContain('texelFetch(atlasTex, ivec2(0), 0)');
    expect(glsl).toContain('vec2 pts[2] = vec2[2](vec2(0.0), vec2(1.0));');
    expect(glsl).toContain('uint bits = floatBitsToUint(a);');
    expect(glsl).toContain('dFdx(d)');
    expect(glsl).toContain('atan(pts[1].x, float(bits))');
  });

  it('nests select, whatever the conditions compare', () => {
    const glsl = wgslToGlsl(
      `fn pick(a: f32, b: f32, x: f32) -> f32 {
  return select(select(a, b, x > 0.5), select(b, 1.0, x < 0.1), x < 1.0);
}`,
    );
    expect(glsl).toContain(
      'return ((x < 1.0) ? (((x < 0.1) ? (1.0) : (b))) : (((x > 0.5) ? (b) : (a))));',
    );
  });
});

describe('every pipeline', () => {
  it('was collected', () => {
    expect(PROGRAMS.length).toBeGreaterThanOrEqual(14);
  });

  it.each(PROGRAMS.map((p) => [p.label, p] as const))('%s builds as WGSL', (_, desc) => {
    const code = buildWgsl(desc);
    expect(code).toContain('@vertex');
    expect(code.includes('@fragment')).toBe(desc.outputs.length > 0);
  });

  it.each(PROGRAMS.map((p) => [p.label, p] as const))(
    '%s translates to GLSL ES 3.00',
    (_, desc) => {
      const { vertex, fragment } = buildGlsl(desc);
      for (const stage of [vertex, fragment]) {
        expect(stage.startsWith('#version 300 es')).toBe(true);
        // No WGSL syntax may survive the translation.
        expect(stage).not.toMatch(/\b(?:let|var|fn)\s|\bvec[234][fiu]\b|\b[fiu]32\b|->|@\w+/);
        expect(stage).not.toContain('undefined');
      }
    },
  );
});

const bare = (code: string) => code.replace(/\/\/.*$/gm, '').replace(/\s+/g, '');

describe('squeezed shaders (what a build ships)', () => {
  it('say the same as the sources', () => {
    for (const desc of PROGRAMS) {
      const squeezed = { ...desc, code: squeezeShader(desc.code) };
      expect(squeezed.code.length).toBeLessThan(desc.code.length);
      const [a, b] = [buildGlsl(desc), buildGlsl(squeezed)];
      expect(bare(b.vertex)).toBe(bare(a.vertex));
      expect(bare(b.fragment)).toBe(bare(a.fragment));
      expect(bare(buildWgsl(squeezed))).toBe(bare(buildWgsl(desc)));
    }
  });

  it('keep code that shares its line with a comment in a template', () => {
    const code =
      "const url = 'https://a.b'; // why\n    // gone\n\n  let x = `fn f() {\n    // gone\n    g();`;";
    expect(squeezeTemplates(code)).toBe(
      "const url = 'https://a.b'; // why\nlet x = `fn f() {\ng();`;",
    );
  });
});

describe('shader sources', () => {
  // WGSL and GLSL leave smoothstep undefined when low >= high, so a falling
  // edge must be written as 1 - smoothstep(low, high, x) to behave the same on
  // every driver. The footer's GLSL lives inline in its component.
  const sources = import.meta.glob(['../shaders/*.wgsl', '../../components/FooterShader.svelte'], {
    query: '?raw',
    import: 'default',
    eager: true,
  });

  it('name nothing with a word GLSL reserves', () => {
    const taken = new Set<string>();
    for (const { label, code } of PROGRAMS)
      for (const [, name] of code.matchAll(/\b(?:let|var|const|fn)\s+(\w+)/g))
        if (RESERVED.has(name)) taken.add(`${label}: ${name}`);
    expect([...taken]).toEqual([]);
  });

  // pow() of a negative number is NaN on a GPU, even squared: a white or black
  // pixel that bloom then spreads. Squares are written as products.
  it('never raise a difference to a power', () => {
    const risky: string[] = [];
    for (const [file, code] of Object.entries(sources))
      if (file.endsWith('.wgsl'))
        for (const [call] of (code as string).matchAll(/pow\(\(?[\w.[\]]+ - .*/g))
          if (!/^pow\(1\.0 - (?:clamp|max|abs)\(/.test(call)) risky.push(`${file}: ${call}`);
    expect(risky).toEqual([]);
  });

  it('never call smoothstep with reversed literal edges', () => {
    const reversed: string[] = [];
    for (const [file, code] of Object.entries(sources)) {
      for (const m of (code as string).matchAll(
        /smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g,
      )) {
        if (Number(m[1]) >= Number(m[2])) reversed.push(`${file}: ${m[0]}`);
      }
    }
    expect(reversed).toEqual([]);
  });
});
