# Performance — nothing late, nothing flickering, December 23, 2026

Three complaints from the preview: noise in the view of a star system, white pixels flashing over
some planets, and plants and hills that turned up late in flight.

| WebGL2 in software                                        | Before    | After    |
| --------------------------------------------------------- | --------- | -------- |
| Flicker of a still system view, mean change per frame     | 4.41      | 0.003    |
| Pixels that flash for one frame, worst biome found        | 115       | 15       |
| Terrain patches missing near the camera, fast flight, p90 | 36–47     | 0        |
| Distance at which trees appear                            | 260 m     | 640 m    |
| Vertices of the plants in view, jungle                    | 11.8 M    | 1.7 M    |
| Plants of one frame, jungle / meadow                      | 361 / 162 | 170 / 18 |

Flashes were counted in flight at 25 m, at 625×360: all 57 biomes now, six of them before. A flash is
a pixel brighter than everything within three pixels of it, one frame earlier and one frame later. The last row is in
milliseconds.

- **Noise per frame is gone.** The core of the galaxy is lit analytically, the dither of the volume
  stands still, and a second pass settles what the ray march leaves behind.
- **White pixels** came from powers of slightly negative numbers (NaN, which bloom spread),
  specks of snow and pollen that jumped metres between two frames, and leaves thinner than a pixel.
  Specks are now smeared along their path and fade with speed; small plants end where they would
  get smaller than a pixel.
- **Distant planets take four samples a pixel.** A planet of thirty pixels packs whole biomes into
  each of them and used to sparkle as it turned.
- **Plants are placed once, ahead of the camera.** Chunks of 16×16 cells are placed when they come
  near, and kept. The CPU twin of the placement rule lists the cells that can hold a plant (checked:
  0 of 105,000 placed plants missing from the lists), culls each plant and picks one of two meshes. It
  costs about a millisecond a frame in fast flight and stops after 2.5.
- **Terrain loads what is largest on screen first**, not the coarsest level first.

---

# Performance — faster start, December 23, 2026

The wait for the galaxy was mostly the wait for its shaders.

| Cold start, WebGPU on SwiftShader                    | Before  | After   |
| ---------------------------------------------------- | ------- | ------- |
| Page open to first frame, localhost                  | 2276 ms | 357 ms  |
| Galaxy visible over a shaped link (40 ms, 20 Mbit/s) | 2.9 s   | 0.9 s   |
| Shaders of the first frame, from device to ready     | 2094 ms | 166 ms  |
| All 18 pipelines, one after another                  | 7249 ms | 2044 ms |

Medians of three runs (the last row: a single pass) with a fresh profile and no shader cache.
SwiftShader compiles on the CPU, so read these as proportions; a real driver has not been timed.

- **Noise is called once, not dozens of times.** Shader compilers paste a function in at every
  call. Sixteen relief styles with their own calls to the same noise turned the placement of plants
  into some 180,000 tokens. The styles now gather their ingredients first, in loops with
  a single call each, and combine them afterwards: 14,500 tokens, 3.2 s to 0.22 s. The same goes for
  clouds, gas giants, seas and the ground. The rewrite was compared with the old functions on 4096
  points per style and differed by 4e-7 at most.
- **Then the relief itself changed.** Biome weights are now relative and cellular features fade out at
  the borders of their cells: most planets used to have sheer walls where one biome cut into another.
- **Only what is on screen compiles first.** Star systems compile behind the first frame of the
  galaxy, then planets. A flight that outruns them slows to a drift until they are ready.
- **Fewer round trips.** The worker starts downloading together with the interface instead of after
  it, the WebGPU backend is part of it, the adapter is requested once, and pipelines no longer wait
  for the compiler's messages unless they fail.

Lighthouse 12.8.2 over plain HTTP/1.1 `vite preview` stays at 100 / 100 / 100 / 100 (mobile FCP
1.4 s, LCP 1.5 s, TBT 0 ms, CLS 0; desktop 0.4 s, 0.5 s, 0 ms, 0).

---

# Performance — cheaper frames, December 23, 2026

The nebulae, biomes and weather of this release had to pay for themselves.

| Frame (relative cost, WebGL2 in software, 945×572, high) | Before  | After  |
| -------------------------------------------------------- | ------- | ------ |
| Galaxy                                                   | 1745 ms | 820 ms |
| Star system                                              | 1060 ms | 227 ms |

These are medians of five frames on SwiftShader, which runs the same shaders on the CPU: good for
comparing fill cost, not a frame rate. Planet frames measure the same as before there (about
1.6–2 s), because software rendering is bound by filling pixels; what changed is the geometry.

- **The volume march runs at half resolution** in its own pass and is composited under the stars.
  The gas of the deep sky is baked into a map once, at start-up, and only tinted afterwards.
- **Terrain patches are culled by their own bounds.** Each patch used to be padded by the tallest
  relief on the planet, so near the ground hardly anything was culled. Its height range is now
  measured with it (sampled on the CPU twin; checked on 2,160 random patches without a miss): of
  about 590 patches round the camera some 290 are drawn, and about 190 in the near shadow cascade.
- **The far shadow cascade lives for three frames**, or until the sun or the camera has moved.
- **Plants are placed only when their grid moves** to another cell, not every frame.
- **No backdrop blur over the scene.** The browser had to redo it for every frame behind it.
- **Shaders ship without comments and indentation**, which takes 12 KB (gzip) off the worker. With
  about half as many biomes again it is 167 KB, WebGPU backend included (155 KB before).

Lighthouse 12.8.2 over plain HTTP/1.1 `vite preview`: 100 / 100 / 100 / 100 on both presets
(mobile FCP 1.4 s, LCP 1.5 s, TBT 10 ms, CLS 0; desktop 0.4 s, 0.5 s, 0 ms, 0). None of this was
measured on a real GPU or phone; do that before raising any budget.

---

# TypeGPU renderer — October 7, 2026

The hero no longer waits for a click. The Three.js / Threlte scenes were replaced by a
TypeGPU engine that runs in a worker, so the galaxy can start on its own after `load`
without touching the scores below.

## Initial delivery

Lighthouse 12.8.2, production build served over HTTP/2 with gzip and immutable caching
(a small local server that mirrors Vercel's CDN), default mobile preset (simulated Slow 4G,
4× CPU) and desktop preset. The galaxy UI chunk and the worker are requested during the
audit.

| Run        | Performance | Accessibility / Best Practices / SEO | FCP   | LCP   | SI    | TBT  | CLS |
| ---------- | ----------- | ------------------------------------ | ----- | ----- | ----- | ---- | --- |
| Mobile, #1 | 100         | 100 / 100 / 100                      | 1.0 s | 1.2 s | 1.0 s | 0 ms | 0   |
| Mobile, #2 | 100         | 100 / 100 / 100                      | 1.0 s | 1.2 s | 1.0 s | 0 ms | 0   |
| Desktop    | 100         | 100 / 100 / 100                      | 0.3 s | 0.3 s | 0.3 s | 0 ms | 0   |

These are lab runs on one machine, not field data. Over plain HTTP/1.1 `vite preview` the
numbers are a little worse, as before; compare like with like.

## Why an always-on galaxy costs nothing up front

- **Nothing renderer-related is in the prerendered HTML or the entry chunks.** The layout
  imports `GalaxyHero.svelte` (≈20 KB, 7 KB gzip, plus 3 KB of CSS) only after the `load`
  event, in an idle callback with a 1.2 s timeout. The placeholder keeps the hero's height,
  so nothing shifts.
- **The engine runs in a module worker.** The hero calls `transferControlToOffscreen()` and
  posts the canvas to `engine/worker.ts`. TypeGPU, the engine, shader assembly, star-system
  generation and every frame live there: about 150 KB gzip (406 KB + 99 KB raw) that never
  executes on the main thread, which is why it does not register as blocking time. Browsers
  without OffscreenCanvas (and `?thread=main`) run the same engine in-page.
- **First frame.** Under mobile emulation the first galaxy frame lands about three seconds
  after `load`; the canvas fades in when the worker reports it.

## Rendering budgets

- **Backends.** WebGPU through TypeGPU when available; otherwise WebGL2 with the same WGSL
  translated to GLSL ES 3.00 (`?renderer=webgl` forces it). Pipelines compile asynchronously
  (`createRenderPipelineAsync`, `KHR_parallel_shader_compile`); the planet pipelines compile
  in the background while you look at the galaxy.
- **Quality presets** are picked from cheap hints (touch, screen size, cores, memory,
  software adapter): render scale, pixel budgets (2.1 M px in space and 1.3 M px on a planet
  for high), raymarch steps, star counts, patch resolution (33² or 17²) and atlas size. The
  Tune panel can override the runtime part. Sustained slow frames lower the render scale
  further; headroom restores it.
- **Frame pacing.** 60 fps while you interact, fly or stand on a planet; an idle galaxy
  drops to 30 fps and an idle system to 45. Nothing renders while paused, off screen or in a
  hidden tab.
- **Terrain.** Patch heights and climate are generated once per patch on the GPU into a
  float atlas (up to 16 patches a frame) and reused; selection runs on the CPU in double
  precision and only eye-relative positions reach the GPU, so there is no jitter at 2 m above
  a 150 km planet. Patches split by distance from the actual ground (not sea level) and, from
  the slots left over, by geometric error estimated from the CPU terrain twin.
- **Plants.** A placement pass writes positions for up to ten plant layers and a grass layer
  into an atlas, chunk by chunk, once per chunk; instanced draws read it. The CPU only lists the
  cells to draw, plant by plant, with a full mesh close by and a coarse one beyond 18 heights.
- **Shadows.** Two cascades (150 m and 2.6 km), texel-snapped; casters are culled by their
  light-space footprint and the caster list reuses one buffer.

## Validation

- `bun run test:unit` (116 tests): camera rigs, flights and jumps, the time-lapse, weather, plant
  meshes and chunks, the census of the galaxy, system generation limits and determinism, noise and terrain
  continuity (no tears), landing sites, quadtree refinement, the WGSL → GLSL translator, and a WGSL and a
  GLSL build of every pipeline.
- `bun run test:e2e` (9 tests): routes, titles and landmarks, and the galaxy mounting on its
  own after load without page errors.
- GPU/CPU terrain parity was checked by reading the patch atlas back and comparing it with
  the CPU twin: near the camera they agree within a few metres.
- Headless Chrome with the real GPU (WebGPU) and with `?renderer=webgl` covered the galaxy,
  system and planet views, landings on every archetype and a full day/night cycle.

## Known limits

- Neighbouring terrain patches of different levels carry different noise octaves; where
  they disagree by tens of metres, the crack-hiding skirt can show as a short wall, shaded like the
  edge it hangs from. Stitching or geomorphing would remove it.
- Touch emulation on a desktop GPU says nothing about phone frame rates. Profile a mid-range
  Android phone and an iPhone in flight, on landing and after a few minutes of thermal load
  before raising budgets.

## Reproduce

```sh
bun install --frozen-lockfile
bun run verify
bun run test:e2e
bun run preview -- --host 127.0.0.1 --port 4173
npx --yes lighthouse@12.8.2 http://127.0.0.1:4173 --only-categories=performance,accessibility,best-practices,seo --chrome-flags="--headless --no-sandbox" --output=json --output-path=output/playwright/lighthouse-mobile.json
```

In PowerShell, quote the entire `--only-categories=...` argument so the commas are not
interpreted as an array. Restart `vite preview` after rebuilding so its manifest and hashed
assets belong to the same build.

---

# Earlier: Three.js renderer — September 13, 2026

Kept for history; the numbers below predate the TypeGPU engine.

## Initial delivery

Lighthouse 12.8.2, mobile preset, simulated Slow 4G / 4× CPU throttling. Local
measurements use production builds served by `vite preview` over HTTP/1.1. These
are individual lab runs, not field data or a statistically significant speedup.

| Build / endpoint              | Performance | Accessibility / Best Practices / SEO | FCP    | LCP    | TBT   |
| ----------------------------- | ----------- | ------------------------------------ | ------ | ------ | ----- |
| Existing live deployment      | 98          | 100 / 100 / 100                      | 1.52 s | 1.63 s | 10 ms |
| Original local build          | 99          | 100 / 100 / 100                      | 1.57 s | 1.91 s | 3 ms  |
| Updated local build           | 99          | 100 / 100 / 100                      | 1.66 s | 1.90 s | 36 ms |
| Smoothed flights / split CSS  | 100         | 100 / 100 / 100                      | 1.22 s | 1.53 s | 0 ms  |
| Follow-up, independent repeat | 100         | 100 / 100 / 100                      | 1.22 s | 1.62 s | 0 ms  |
| Final build, tuning panel fix | 100         | 100 / 100 / 100                      | 1.22 s | 1.54 s | 0 ms  |
| PR build, original favicon    | 100         | 100 / 100 / 100                      | 1.21 s | 1.61 s | 0 ms  |

The final local desktop-preset run scored 100 in all four categories, with FCP
0.33 s, LCP 0.44 s and TBT 0 ms. Mobile and desktop presets use different
throttling and scoring curves.

Do not compare the live endpoint directly to localhost to attribute a gain.
The first update's local LCP difference was small enough to be measurement noise.
The follow-up reduces both first paint and LCP through CSS delivery and module
discovery. The existing deployment's Speed Index was 3.27 s; its waterfall warrants
checking again after deployment. The June 19 all-100 report remains a historical
snapshot on the About page.

The shared stylesheet had grown past the previous 40 KB inlining threshold,
putting it back on the critical request path. The 64 KB threshold covers it; CSS is
also split into shared/CV, article and interactive-3D entries. The initial shared
asset drops from 47.41 to 26.26 KB (gzip 9.24 to 5.89 KB). Articles keep their own
typography and utilities, including direct About visits.

The prerender hook preloads the route and entry modules instead of every shared
dependency (four initial hints instead of fourteen). This avoids competing with
HTML delivery while still discovering hydration code early. Disabling all hints
improved FCP but delayed LCP, so that variant was discarded. No artificial startup
delay, audit detection or disabled hydration is used. Star-rating clipping is now
CSS-only, removing geometry reads from offscreen components during hydration.

Three.js now loads only after Explore or desktop hover inside the hero; ordinary
scrolling and CV navigation do not initialize WebGL. Destination scenes and the
debug panel remain separate lazy imports.

## Rendering and responsiveness

- Compact screens or devices with at most four logical cores start with a 1.25
  DPR ceiling; other devices use 1.75. Sustained slow frames reduce DPR down to
  0.75, while sustained headroom restores it gradually. This is a conservative
  heuristic, not GPU detection. Resolution changes pause during guided travel to
  avoid reallocating the drawing buffer in the middle of a flight.
- Terrain grids use 112 or 192 segments. Vertex normals use three height samples
  including the center, and the fragment shader reuses interpolated climate
  weights. CPU and GPU still share the same underlying height/climate equations.
- Flora placement is generated in bounded batches. Instance transforms and colors
  upload only when placement changes. Paused, hidden and offscreen scene tasks
  stop; on-demand rendering still handles the first static frame.
- Camera completion drives scene changes and unlocks controls. Each scene owns
  its camera reference, preventing the outgoing camera from capturing an incoming
  flight. Camera position, orientation and veil use the scene's frame clock.
- Quintic easing gives zero endpoint velocity and acceleration. Flights last
  2.6–3.2 seconds per scene, with restrained banking; orbital motion freezes during
  guided approaches. OrbitControls are suspended, and departures release them
  without reapplying their distance limits. Previously that clamp snapped a system
  departure back inward in its final frame.
- Planet entry starts at the exact animated pose and follows a continuous curve
  lifted above intermediate ridges. It no longer jumps from one initial altitude
  to another or follows every bump under the camera. Grid coverage and fog morph
  together rather than switching abruptly at an altitude threshold.
- Incoming scenes compile their shader programs before their flight clock starts.
  Vegetation allocates its instance-color attribute before this warmup.

Desktop Chromium and touch emulation at 390 × 844 / DPR 3 completed
galaxy → system → planet → system → galaxy without page errors. Touch tests used
simultaneous joystick and boost input, verified release, and measured a canvas DPR
of approximately 1.25. CPU/GPU transform-feedback checks across 42 samples on seven
planet archetypes found maximum height error 0.00079 and climate-weight error
0.00032. All 15 unit tests and seven Chromium smoke tests passed. Reduced-motion
navigation completed the same round trip with a static planet; an interrupted
initial import recovered through the reload action.

The follow-up repeated the desktop and touch round trips. A WebGL view-matrix
capture verified the departure endpoint no longer snaps inward; the regression
test also exercises real OrbitControls with a restrictive `maxDistance`. Landing
tests sample terrain clearance along the full curve across four system seeds.
The lazy tuning panel uses explicit inline placement: its default draggable child
previously left the overflow container with zero height. Browser verification
checked the visible panel, regeneration and Escape dismissal after the fix.

Touch emulation on an RTX 4070 Ti does not establish real phone frame rates.
Profile a physical midrange Android phone and iPhone before raising render budgets.
Check frame-time percentiles during landing, flight through vegetation, and return
travel; repeat after a few minutes to include thermal throttling. Initial-load
Lighthouse scores do not include these interactive workloads.

## Three.js and TypeGPU

Keep Three.js for this update, but do not rule out
[TypeGPU](https://docs.swmansion.com/TypeGPU/why-typegpu/). It provides typed GPU
programming and can work **with** Three.js through
[`@typegpu/three`](https://docs.swmansion.com/TypeGPU/ecosystem/typegpu-three/).
Potential useful work includes computing and caching terrain height, normals and
biome weights once, then reusing them instead of evaluating procedural noise at
every vertex on every frame. A renderer replacement by itself does not remove
pixel overdraw, geometry cost or CPU placement work.

The current scenes use custom GLSL ShaderMaterial programs. Three.js's
[WebGPU renderer migration guide](https://threejs.org/manual/en/webgpurenderer)
requires moving these to node materials / TSL. That is a shader migration plus
cross-backend visual validation. TypeGPU's
[WebGL compatibility layer](https://docs.swmansion.com/TypeGPU/ecosystem/typegpu-gl/)
is experimental and supports a subset of WebGPU capabilities.

A useful next experiment is one isolated terrain renderer using the same seed,
camera path, resolution and geometry budget, compared on physical devices. A
measured frame-time win with acceptable fallback coverage would justify a wider
migration. This update does not claim or assume one.

The camera bugs fixed here are independent of the GPU API. Initial-load
Lighthouse also runs before Three.js is loaded, so a GPU migration cannot explain
or improve those current first-load scores.

## SvelteKit 3

On September 13 the registry had stable Kit `2.70.3` and next `3.0.0-next.27`,
and the project stayed on the stable release. On November 18 it moved to Kit
`3.3.1`, following the official
[migration guide](https://svelte.dev/docs/kit/migrating-to-sveltekit-3): the
options from `svelte.config.js` are now passed to `sveltekit()` in
`vite.config.ts`, `$lib` became `#lib` through the `imports` field of
`package.json`, `$app/environment` became `$app/env`, and `tsconfig.json`
extends `$app/tsconfig`. Kit 3 needs Node 22.17 or newer.

This was a compatibility migration, with no expected benefit to the frame loop
or first paint. The prerendered home page came out within 200 bytes of the Kit 2
build, with one more `modulepreload` link. The mobile 100 result above was
measured on Kit 2 and has not been measured again.
