import type { Backend, GpuBuffer, Pass, Pipeline, Texture, UniformBuffer } from '../gpu/backend';
import { BlockData } from '../gpu/blocks';
import { FLORA_JOBS, FloraDrawBlock, FloraPlaceBlock } from './blocks';
import { FloraField, GRASS, TILE, type Chunk, type FloraView, type SpotList } from './floraField';
import { floraDrawProgram, floraPlacementProgram, floraShadowProgram } from './floraPrograms';
import { FACES } from './quadtree';
import { FLORA_KINDS, buildFloraMeshes, buildGrassMesh } from '../world/floraMeshes';
import type { PlanetData } from '../world/system';

export interface FloraQuality {
  /** Metres of grass around the camera. */
  grass: number;
  /** Share of the full reach of every other plant. */
  reach: number;
  /** Side of the placement atlas in texels. */
  atlas: number;
  /** Chunks placed per frame at most. */
  budget: number;
}

/** Milliseconds a frame may spend on looking where plants grow. */
const PATIENCE = 2.5;

interface Mesh {
  buffer: GpuBuffer;
  count: number;
  height: number;
}

interface Draw {
  mesh: Mesh;
  uniform: UniformBuffer;
  spots: GpuBuffer;
  instances: number;
}

/**
 * Plants around the camera: runs the GPU placement pass for the chunks the
 * field asks for and issues a few instanced draws per kind.
 */
export class FloraLayer {
  private placeA: Texture;
  private placeB: Texture;
  /** Full and coarse mesh per kind; the grass has its own index. */
  private meshes = new Map<number, [Mesh, Mesh]>();
  private pipelines!: { place: Pipeline; draw: Pipeline; shadow: Pipeline };
  private readonly field: FloraField;
  private readonly placeUniform: UniformBuffer;
  private readonly placeData = new BlockData(FloraPlaceBlock);
  private readonly drawData = new BlockData(FloraDrawBlock);
  /** A uniform per kind and a list of plants per draw, reused every frame. */
  private uniforms: UniformBuffer[] = [];
  private lists: GpuBuffer[] = [];
  private used = 0;
  private jobs: Chunk[] = [];
  private draws: Draw[] = [];
  private shadows: [Draw[], Draw[]] = [[], []];

  constructor(
    private readonly backend: Backend,
    private readonly quality: FloraQuality,
  ) {
    const target = (label: string) =>
      backend.createTexture({
        width: quality.atlas,
        height: quality.atlas,
        format: 'rgba32float',
        render: true,
        label,
      });
    this.placeA = target('flora placement A');
    this.placeB = target('flora placement B');
    const load = (mesh: { vertices: Float32Array; count: number; height: number }): Mesh => ({
      buffer: backend.createBuffer('vertex', mesh.vertices),
      count: mesh.count,
      height: mesh.height,
    });
    const [full, coarse] = [buildFloraMeshes(), buildFloraMeshes(true)];
    FLORA_KINDS.forEach((kind, i) =>
      this.meshes.set(i, [load(full.get(kind)!), load(coarse.get(kind)!)]),
    );
    this.meshes.set(GRASS, [load(buildGrassMesh()), load(buildGrassMesh(true))]);
    this.placeUniform = backend.createUniform(FloraPlaceBlock);
    this.field = new FloraField({
      tiles: (quality.atlas / TILE) ** 2,
      reach: quality.reach,
      grass: quality.grass,
      heightOf: (kind) => this.meshes.get(kind)![0].height,
    });
  }

  /** Free the placement targets and plant meshes (the backend outlives us). */
  destroy() {
    const b = this.backend;
    b.destroyTexture(this.placeA);
    b.destroyTexture(this.placeB);
    for (const pair of this.meshes.values()) for (const { buffer } of pair) b.destroyBuffer(buffer);
    this.meshes.clear();
  }

  async init() {
    const [place, draw, shadow] = await Promise.all([
      this.backend.createPipeline(floraPlacementProgram()),
      this.backend.createPipeline(floraDrawProgram()),
      this.backend.createPipeline(floraShadowProgram()),
    ]);
    this.pipelines = { place, draw, shadow };
  }

  /** Metres at which trees end, for the colour that stands in for them. */
  get treeReach() {
    return 600 * this.quality.reach;
  }

  /** Choose what to place and what to draw this frame. */
  update(planet: PlanetData, view: FloraView, now: number) {
    const { meters } = planet;
    const { eye } = view;
    const budget = Math.min(this.quality.budget, FLORA_JOBS);
    this.jobs = this.field.update(planet, eye, now, budget, PATIENCE);
    if (this.jobs.length) this.writeJobs(meters);
    this.used = 0;
    this.draws = [];
    this.shadows = [[], []];
    const d = this.drawData;
    this.field.species.forEach((s, i) => {
      const chosen = this.field.select(s, view);
      if (!chosen.chunks.length) return;
      d.set('layer', s.kind, chosen.reach / meters, meters, this.quality.atlas / TILE);
      chosen.chunks.forEach((c, k) =>
        d.item(
          'chunks',
          k,
          c.origin[0] - eye[0],
          c.origin[1] - eye[1],
          c.origin[2] - eye[2],
          c.tile * 2 + this.field.grown(c, now),
        ),
      );
      const uniform = (this.uniforms[i] ??= this.backend.createUniform(FloraDrawBlock));
      this.backend.writeUniform(uniform, d.data);
      const [full, coarse] = this.meshes.get(s.kind)!;
      const add = (to: Draw[], mesh: Mesh, list: SpotList) => {
        if (list.count) to.push({ mesh, uniform, spots: this.upload(list), instances: list.count });
      };
      add(this.draws, full, chosen.near);
      add(this.draws, coarse, chosen.far);
      add(this.shadows[0], full, chosen.nearShadow);
      add(this.shadows[0], coarse, chosen.farShadow);
      add(this.shadows[1], coarse, chosen.distantShadow);
    });
  }

  /** Into the next free buffer, made larger where the list outgrew it. */
  private upload({ data, count }: SpotList) {
    const i = this.used++;
    if (!this.lists[i] || this.lists[i].size < count * 4) {
      if (this.lists[i]) this.backend.destroyBuffer(this.lists[i]);
      this.lists[i] = this.backend.createBuffer('vertex', Math.max(count * 2, 512) * 4);
    }
    this.backend.writeBuffer(this.lists[i], data.subarray(0, count));
    return this.lists[i];
  }

  private writeJobs(meters: number) {
    const d = this.placeData;
    const perRow = this.quality.atlas / TILE;
    d.set('params', this.quality.atlas, meters, 10, TILE);
    this.jobs.forEach((c, i) => {
      const [N, U, V] = FACES[c.face];
      const angle = (k: number) => (((k + 0.5) * TILE * 2) / c.cells - 1) * (Math.PI / 4);
      const [tu, tv] = [Math.tan(angle(c.u)), Math.tan(angle(c.v))];
      const length = Math.hypot(1, tu, tv);
      const at = (k: number) => (N[k] + U[k] * tu + V[k] * tv) / length;
      d.item('tile', i, (c.tile % perRow) * TILE, Math.floor(c.tile / perRow) * TILE, c.kind, 0);
      d.item('cell', i, c.u * TILE, c.v * TILE, c.cells, c.face);
      d.item('origin', i, at(0), at(1), at(2), length);
    });
    this.backend.writeUniform(this.placeUniform, d.data);
  }

  /** The placement pass (before the terrain pass in the same frame). */
  place(planetUniform: UniformBuffer, planetTex: Texture) {
    if (!this.jobs.length) return;
    const pass = this.backend.beginPass({
      color: [this.placeA, this.placeB],
      clearColor: null,
      label: 'flora placement',
    });
    pass.draw({
      pipeline: this.pipelines.place,
      uniforms: [planetUniform, this.placeUniform],
      textures: [planetTex],
      count: 6,
      instances: this.jobs.length,
    });
    pass.end();
    this.jobs = [];
  }

  draw(pass: Pass, planetUniform: UniformBuffer, planetTex: Texture, shadows: Texture[]) {
    for (const { mesh, uniform, spots, instances } of this.draws)
      pass.draw({
        pipeline: this.pipelines.draw,
        uniforms: [planetUniform, uniform],
        textures: [this.placeA, this.placeB, planetTex, shadows[0], shadows[1]],
        vertexBuffers: [mesh.buffer, spots],
        count: mesh.count,
        instances,
      });
  }

  /** Plants into a shadow cascade; grass is too fine to matter. */
  drawShadow(pass: Pass, planetUniform: UniformBuffer, cascade: UniformBuffer, index: number) {
    for (const { mesh, uniform, spots, instances } of this.shadows[index])
      pass.draw({
        pipeline: this.pipelines.shadow,
        uniforms: [planetUniform, uniform, cascade],
        textures: [this.placeA, this.placeB],
        vertexBuffers: [mesh.buffer, spots],
        count: mesh.count,
        instances,
      });
  }
}
