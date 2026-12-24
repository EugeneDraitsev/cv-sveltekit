import type { Backend, GpuBuffer, Pipeline, Texture, UniformBuffer } from '../gpu/backend';
import { BlockData } from '../gpu/blocks';
import { GalaxyBlock, PostBlock, SystemBlock } from './blocks';
import {
  backgroundProgram,
  bakeSkyProgram,
  bakeVolumeProgram,
  bloomProgram,
  compositeProgram,
  galaxyStarsProgram,
  galaxySettleProgram,
  galaxyVolumeProgram,
  skyStarsProgram,
  systemProgram,
  systemStarsProgram,
} from './programs';
import type { Quality } from './quality';
import { PLANET_TEX_ROWS, PLANET_TEX_WIDTH } from '../world/pack';
import { PlanetLayer, type PlanetView } from './planetLayer';
import type { PlanetBlock } from './blocks';
import type { PlanetData } from '../world/system';

export interface FrameDesc {
  galaxy: BlockData<typeof GalaxyBlock.fields>;
  /** Draw the background (sky, nebulae, galaxy) / galaxy stars / sky stars / markers. */
  background: boolean;
  /** Resolution of the galaxy's volume march, as a share of the frame's. */
  volumeScale: number;
  galaxyStars: boolean;
  skyStars: boolean;
  markers: boolean;
  system: BlockData<typeof SystemBlock.fields> | null;
  post: BlockData<typeof PostBlock.fields>;
  planet: {
    data: BlockData<typeof PlanetBlock.fields>;
    view: PlanetView;
    budget: number;
    info: PlanetData;
    now: number;
    /** Surface renderer weight (0: only the orbital sphere shows). */
    mix: number;
  } | null;
}

/**
 * Owns GPU resources and records each frame: galaxy volume, star layers,
 * the analytic star system, bloom and the final grade.
 */
export class Renderer {
  width = 0;
  height = 0;
  private hdr!: Texture;
  private blooms: Texture[] = [];
  private volume!: Texture;
  private skyField!: Texture;
  /** The volume march as drawn, and with the pattern of its rays averaged out. */
  private march: Texture | null = null;
  private settled: Texture | null = null;
  private planetTex: Texture;
  private pipelines!: Record<
    'march' | 'settle' | 'background' | 'stars' | 'systems' | 'bloom' | 'composite',
    Pipeline
  >;
  /** What only a view from inside a star system draws; see ensureSystem(). */
  private inner: { system: Pipeline; sky: Pipeline } | null = null;
  private innerLoad: Promise<void> | null = null;
  private galaxyUniform: UniformBuffer;
  private systemUniform: UniformBuffer;
  private postUniform: UniformBuffer;
  private markerBuffer: GpuBuffer | null = null;
  private markerCount = 0;
  planet: PlanetLayer | null = null;
  private destroyed = false;
  private planetLoad: Promise<PlanetLayer> | null = null;
  readonly volumeDims: [number, number, number, number];
  readonly atlasSize: [number, number];

  constructor(
    readonly backend: Backend,
    private quality: Quality,
  ) {
    this.galaxyUniform = backend.createUniform(GalaxyBlock);
    this.systemUniform = backend.createUniform(SystemBlock);
    this.postUniform = backend.createUniform(PostBlock);
    const [vx, vy, vz] = quality.volume;
    const cols = Math.ceil(Math.sqrt(vy * (vz / vx)));
    this.volumeDims = [vx, vy, vz, cols];
    this.atlasSize = [vx * cols, vz * Math.ceil(vy / cols)];
    this.planetTex = backend.createTexture({
      width: PLANET_TEX_WIDTH,
      height: PLANET_TEX_ROWS,
      format: 'rgba32float',
      label: 'planet data',
    });
  }

  /**
   * Compile what the view of the galaxy draws, then bake the galaxy and the gas
   * of the deep sky. Everything else compiles behind the first frame. Progress
   * is the share of shader source compiled so far, a fair proxy for driver time.
   */
  async init(onProgress?: (fraction: number) => void) {
    const b = this.backend;
    const programs = [
      bakeVolumeProgram(),
      bakeSkyProgram(),
      galaxyVolumeProgram(),
      galaxySettleProgram(),
      backgroundProgram(),
      galaxyStarsProgram(),
      systemStarsProgram(),
      bloomProgram(),
      compositeProgram(),
    ];
    const total = programs.reduce((sum, desc) => sum + desc.code.length, 0);
    let done = 0;
    const [bake, bakeSky, march, settle, background, stars, systems, bloom, composite] =
      await Promise.all(
        programs.map((desc) =>
          b.createPipeline(desc).then((pipeline) => {
            done += desc.code.length;
            onProgress?.(done / total);
            return pipeline;
          }),
        ),
      );
    this.pipelines = { march, settle, background, stars, systems, bloom, composite };
    this.volume = b.createTexture({
      width: this.atlasSize[0],
      height: this.atlasSize[1],
      format: 'rgba16float',
      render: true,
      label: 'galaxy volume atlas',
    });
    this.skyField = b.createTexture({
      width: this.quality.skyMap,
      height: this.quality.skyMap,
      format: 'rgba16float',
      render: true,
      label: 'sky gas',
    });
    // Bake both fields once; they never change afterwards. A uniform buffer
    // takes one upload per frame, so each bake is a frame of its own.
    const data = new BlockData(GalaxyBlock);
    const bakeInto = (target: Texture, pipeline: Pipeline, label: string) => {
      data.vec('volume', this.volumeDims).set('atlas', target.width, target.height, 1, 1);
      b.writeUniform(this.galaxyUniform, data.data);
      b.beginFrame();
      const pass = b.beginPass({ color: [target], clearColor: [0, 0, 0, 0], label });
      pass.draw({ pipeline, uniforms: [this.galaxyUniform], count: 3 });
      pass.end();
      b.endFrame();
    };
    bakeInto(this.volume, bake, 'bake volume');
    bakeInto(this.skyField, bakeSky, 'bake sky');
  }

  /** Compile the view from inside a star system, in the background. */
  ensureSystem() {
    this.innerLoad ??= Promise.all([
      this.backend.createPipeline(systemProgram()),
      this.backend.createPipeline(skyStarsProgram()),
    ]).then(([system, sky]) => {
      this.inner = { system, sky };
    });
    return this.innerLoad;
  }

  /** Star systems can be drawn. */
  get systemReady() {
    return this.inner !== null;
  }

  /**
   * Planet surfaces render into 32-bit float targets (patch atlas, plant
   * placement, distances), and blended passes also write those distances:
   * WebGL2 needs EXT_color_buffer_float and float blending (or per-attachment
   * blend state) for that.
   */
  get surfaceSupported() {
    return this.backend.floatTargets && this.backend.floatBlend;
  }

  /** Compile the planet pipelines (in the background, before any landing). */
  ensurePlanet() {
    this.planetLoad ??= (async () => {
      if (!this.surfaceSupported) throw new Error('Planet surfaces need float render targets');
      const layer = new PlanetLayer(this.backend, this.quality);
      try {
        await layer.init();
      } catch (error) {
        // A driver rejected a pipeline: the engine stays in orbit with this
        // backend, so give back the atlas, shadow maps and buffers now.
        if (!this.destroyed) layer.destroy();
        throw error;
      }
      // Disposed while the pipelines compiled: allocate nothing more.
      if (this.destroyed) throw new Error('Renderer was destroyed');
      layer.resize(this.width, this.height);
      this.planet = layer;
      return layer;
    })();
    return this.planetLoad;
  }

  resize(width: number, height: number) {
    this.planet?.resize(width, height);
    if (width === this.width && height === this.height) return;
    const b = this.backend;
    this.width = width;
    this.height = height;
    b.resize(width, height);
    if (this.hdr) b.destroyTexture(this.hdr);
    for (const t of this.blooms) b.destroyTexture(t);
    this.hdr = b.createTexture({
      width,
      height,
      format: 'rgba16float',
      render: true,
      label: 'hdr',
    });
    this.blooms = [];
    let w = width;
    let h = height;
    for (let i = 0; i < 4; i++) {
      w = Math.max(1, Math.floor(w / 2));
      h = Math.max(1, Math.floor(h / 2));
      this.blooms.push(
        b.createTexture({ width: w, height: h, format: 'rgba16float', render: true }),
      );
    }
  }

  /**
   * The targets of the volume march, a share of the frame's size. It is only
   * replaced when that share really changes, so no flight reallocates it
   * frame after frame.
   */
  private marchTargets(scale: number) {
    const width = Math.max(1, Math.ceil(this.width * scale));
    const height = Math.max(1, Math.ceil(this.height * scale));
    if (this.march?.width !== width || this.march.height !== height) {
      for (const t of [this.march, this.settled]) if (t) this.backend.destroyTexture(t);
      const target = (label: string) =>
        this.backend.createTexture({ width, height, format: 'rgba16float', render: true, label });
      this.march = target('galaxy march');
      this.settled = target('galaxy march, settled');
    }
    return [this.march, this.settled!];
  }

  /** Instance data for the explorable systems: 12 floats per system. */
  setMarkers(data: Float32Array) {
    const b = this.backend;
    if (!this.markerBuffer || this.markerBuffer.size < data.byteLength) {
      if (this.markerBuffer) b.destroyBuffer(this.markerBuffer);
      this.markerBuffer = b.createBuffer('vertex', data.byteLength);
    }
    b.writeBuffer(this.markerBuffer, data);
    this.markerCount = data.length / 12;
  }

  /** Upload a packed star system (see world/pack.ts). */
  setPlanetData(data: Float32Array) {
    this.backend.writeTexture(this.planetTex, data);
  }

  render(frame: FrameDesc) {
    const b = this.backend;
    b.writeUniform(this.galaxyUniform, frame.galaxy.data);
    b.writeUniform(this.postUniform, frame.post.data);
    if (frame.system) b.writeUniform(this.systemUniform, frame.system.data);

    const p = this.pipelines;
    b.beginFrame();
    if (frame.background) {
      const [march, settled] = this.marchTargets(frame.volumeScale);
      const pass = b.beginPass({ color: [march], clearColor: [0, 0, 0, 0], label: 'volume' });
      pass.draw({
        pipeline: p.march,
        uniforms: [this.galaxyUniform],
        textures: [this.volume],
        count: 3,
      });
      pass.end();
      const settle = b.beginPass({ color: [settled], clearColor: null, label: 'settle' });
      settle.draw({ pipeline: p.settle, uniforms: [], textures: [march], count: 3 });
      settle.end();
    }
    const scene = b.beginPass({ color: [this.hdr], clearColor: [0, 0, 0, 1], label: 'scene' });
    if (frame.background && this.settled) {
      scene.draw({
        pipeline: p.background,
        uniforms: [this.galaxyUniform],
        textures: [this.volume, this.skyField, this.settled],
        count: 3,
      });
    }
    if (frame.skyStars && this.inner) {
      scene.draw({
        pipeline: this.inner.sky,
        uniforms: [this.galaxyUniform],
        count: 3,
        instances: this.quality.skyStars,
      });
    }
    if (frame.galaxyStars) {
      scene.draw({
        pipeline: p.stars,
        uniforms: [this.galaxyUniform],
        textures: [this.volume],
        count: 3,
        instances: this.quality.stars,
      });
    }
    if (frame.markers && this.markerBuffer && this.markerCount) {
      scene.draw({
        pipeline: p.systems,
        uniforms: [this.galaxyUniform],
        textures: [this.volume],
        vertexBuffers: [this.markerBuffer],
        count: 3,
        instances: this.markerCount,
      });
    }
    if (frame.system && this.inner) {
      scene.draw({
        pipeline: this.inner.system,
        uniforms: [this.systemUniform],
        textures: [this.planetTex],
        count: 3,
      });
    }
    scene.end();

    let source = this.hdr;
    const planet = frame.planet && this.planet ? this.planet : null;
    if (planet && frame.planet) {
      planet.update(frame.planet.view, frame.planet.budget, frame.planet.info, frame.planet.now);
      planet.writeUniform(frame.planet.data, frame.planet.view.eye, frame.planet.info.meters);
      // Patches and plants keep streaming in while the orbital sphere stands
      // in, so the surface is ready when the view hands over to it.
      planet.build(this.planetTex);
      planet.placeFlora(this.planetTex);
      if (frame.planet.mix > 0) {
        planet.drawShadows(this.planetTex);
        planet.clearDistance();
        planet.drawTerrain(this.hdr, this.planetTex);
        planet.drawAtmosphere(this.hdr, this.planetTex);
        source = planet.output!;
      }
    }
    const graded = source;
    for (const target of this.blooms) {
      const pass = b.beginPass({ color: [target], clearColor: [0, 0, 0, 1], label: 'bloom' });
      pass.draw({ pipeline: p.bloom, uniforms: [this.postUniform], textures: [source], count: 3 });
      pass.end();
      source = target;
    }
    const out = b.beginPass({ color: ['canvas'], clearColor: [0, 0, 0, 1], label: 'composite' });
    out.draw({
      pipeline: p.composite,
      uniforms: [this.postUniform],
      textures: [graded, ...this.blooms],
      count: 3,
    });
    out.end();
    b.endFrame();
  }

  destroy() {
    this.destroyed = true;
    this.backend.destroy();
  }
}
