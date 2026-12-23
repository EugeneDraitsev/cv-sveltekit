import { describe, expect, it } from 'vitest';
import { FLORA_KINDS, buildFloraMeshes, buildGrassMesh } from './floraMeshes';

const FLOATS = 8;
const SOLID = 0;
const GLOWING = 3;

/**
 * Six times the volume a mesh part encloses, going by its normals: positive
 * when they point outwards, negative when the lit side is the inside.
 */
function facing(vertices: Float32Array, part: number) {
  const at = (v: number, o: number) => vertices[v * FLOATS + o];
  const tris: number[] = [];
  for (let v = 0; v < vertices.length / FLOATS; v += 3) if (at(v, 6) === part) tris.push(v);
  const middle = [0, 1, 2].map(
    (k) =>
      tris.reduce((sum, v) => sum + at(v, k) + at(v + 1, k) + at(v + 2, k), 0) / (tris.length * 3),
  );
  let volume = 0;
  for (const v of tris) {
    const p = [0, 1, 2].map((i) => [0, 1, 2].map((k) => at(v + i, k)));
    const e1 = p[1].map((x, k) => x - p[0][k]);
    const e2 = p[2].map((x, k) => x - p[0][k]);
    const area = Math.hypot(
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    );
    for (let k = 0; k < 3; k++) {
      const normal = (at(v, 3 + k) + at(v + 1, 3 + k) + at(v + 2, 3 + k)) / 3;
      volume += ((p[0][k] + p[1][k] + p[2][k]) / 3 - middle[k]) * normal * area;
    }
  }
  return { triangles: tris.length, volume };
}

/** Extent of a mesh along each axis; upwards from the ground. */
function size(vertices: Float32Array) {
  return [0, 1, 2].map((k) => {
    let [low, high] = [Infinity, -Infinity];
    for (let v = k; v < vertices.length; v += FLOATS) {
      low = Math.min(low, vertices[v]);
      high = Math.max(high, vertices[v]);
    }
    return k === 1 ? high : high - low;
  });
}

describe('plant and rock meshes', () => {
  const meshes = buildFloraMeshes();
  const coarse = buildFloraMeshes(true);

  it('exist for every kind, with finite vertices', () => {
    for (const kind of FLORA_KINDS) {
      const mesh = meshes.get(kind);
      expect(mesh, kind).toBeDefined();
      expect(mesh!.vertices.length, kind).toBeGreaterThan(0);
      expect(mesh!.vertices.every(Number.isFinite), kind).toBe(true);
    }
  });

  it('are lit from the outside', () => {
    for (const set of [meshes, coarse])
      for (const kind of FLORA_KINDS) {
        for (const part of [SOLID, GLOWING]) {
          const { triangles, volume } = facing(set.get(kind)!.vertices, part);
          if (triangles) expect(volume, `${kind}, part ${part}`).toBeGreaterThan(0);
        }
      }
  });

  it('keep their shape in the coarse version, for far fewer triangles', () => {
    let [full, few] = [0, 0];
    for (const kind of FLORA_KINDS) {
      const [a, b] = [size(meshes.get(kind)!.vertices), size(coarse.get(kind)!.vertices)];
      for (let k = 0; k < 3; k++) {
        expect(b[k] / a[k], `${kind}, axis ${k}`).toBeGreaterThan(0.7);
        expect(b[k] / a[k], `${kind}, axis ${k}`).toBeLessThan(1.35);
      }
      full += meshes.get(kind)!.count;
      few += coarse.get(kind)!.count;
    }
    expect(few).toBeLessThan(full * 0.45);
    expect(buildGrassMesh(true).count).toBeLessThan(buildGrassMesh().count / 5);
  });
});
