# Eugene Draitsev — CV

My CV site. It is a normal prerendered SvelteKit page — work history, skills, blog — except
the header is a 3D galaxy you can fly into.

**[draitsau.dev](https://draitsau.dev/)** · [Vercel](https://eugene-draitsev.vercel.app/)

![Procedural spiral galaxy rendered above the About section](docs/galaxy.webp)

Click a marked star and the camera flies into its star system. Click a planet there and you
land on it, then fly or walk over terrain streamed in around you. One continuous camera path
links all three levels — no loading screens, no cuts — and the star map takes you from any
planet to any other system in one go. Every system, planet, biome and moon comes from a fixed
seed, so everyone gets the same galaxy; there is just a lot of it: 160 systems, 19 planet
archetypes and 57 biomes, from pine taiga, bamboo groves and karst pillars to floating isles,
prismatic springs, bismuth steps and airless crater highlands. Watch for comets, auroras, meteors
and, when it rains, rainbows.

The stars are dealt out much as in the real Milky Way: most are small and red, hot blue giants
are rare and stay in the arms they were born in, the core and the halo are old, and the middle
is a black hole. A dozen systems lie in a nebula, where something lights one: young stars, a
white dwarf that shed its shell, the wreck a supernova left round its pulsar.

![A blue supergiant in the emission nebula it lights](docs/system.webp)

![A jump from one star to another through the galaxy between them, and the black hole in the middle](docs/travel.webp)

![Floating isles on a luminous world](docs/planet.webp)

![Nine biomes: crimson woods, karst pillars, alpine highlands, bismuth steps, prismatic springs, a jellyfish forest, emerald terraces, dragon trees and ember plates](docs/worlds.webp)

![One sunset in time-lapse: gold, red, violet, then stars and an aurora](docs/dusk.webp)

## Controls

| Action              | Desktop                       | Touch                        |
| ------------------- | ----------------------------- | ---------------------------- |
| Orbit the view      | drag                          | drag                         |
| Zoom                | wheel (after a click)         | pinch                        |
| Enter a star system | click a marked star           | tap the star, then its label |
| Land on a planet    | click it or its name          | tap its name                 |
| Go anywhere         | Star map                      | Star map                     |
| Speed up a flight   | `Space` or Faster             | Faster                       |
| Look around         | drag                          | drag                         |
| Fly                 | `WASD` / arrows               | joystick                     |
| Climb / descend     | `Space` or `E` / `C` or `Q`   | ⬆ / ⬇ buttons                |
| Boost               | `Shift`; the wheel sets speed | ⚡ button                    |
| Walk on the ground  | `F`                           | Walk                         |
| Time-lapse          | `T`                           | Time-lapse                   |
| Go back             | `Esc` or the arrow            | arrow                        |

One row of controls sits at the foot of the hero: on the left where you are, with the way back
(on a planet also its biome and local solar time), on the right a few icons. The star map is a
searchable list of every system and of the planets around you, with a Surprise me button. Expand
fills the window, Pause stops the scene, and Tune, in galaxy view, sets exposure, glow, nebulae,
dust lanes, disk thickness, rotation speed and a quality preset.
With reduced motion requested, the galaxy starts paused and flights shrink to a quick fade.

## How it works

**A renderer of its own, on TypeGPU.** The old Three.js / Threlte scenes are gone. The engine
under [src/lib/galaxy](src/lib/galaxy) is a few thousand lines of TypeScript and WGSL on
[TypeGPU](https://docs.swmansion.com/TypeGPU/): uniform blocks are TypeGPU schemas, shader
modules are resolved by `tgpu.resolve`, and WebGPU runs it. Where WebGPU is missing, the
same WGSL is translated to GLSL ES 3.00 by a small in-house translator and drawn with WebGL2,
so both backends share every shader line.

**It runs off the main thread.** The page hands its canvas to a module worker with
`transferControlToOffscreen()`; parsing TypeGPU, compiling shaders, generating systems and
drawing frames all happen there. The page only loads an 11 KB (gzip) UI chunk once it is idle
after `load`, so the galaxy appears on its own — no Explore button — without costing the
first paint anything. Browsers without OffscreenCanvas run the engine in-page instead.

**Three levels, one camera.** The galaxy is a baked density volume (raymarched through a slice
atlas) plus GPU-procedural stars. A star system is analytic: spheres, rings, eclipses,
atmospheres and orbits are ray-traced in one fullscreen pass, so a planet looks right from any
distance. On landing, a cube-sphere quadtree of terrain patches takes over, built on the GPU
into a height/climate atlas; flights between levels are log-radial or log-altitude so that
30 000 km and 30 m take the same time.

**Terrain height is written twice, and checked.** Once in WGSL for the patches, once in
TypeScript ([world/terrain.ts](src/lib/galaxy/world/terrain.ts)) for the camera, landing
sites and LOD decisions. Both use the same integer-hashed noise, so they agree to a metre on
the GPU; unit tests cover the CPU side and every shader is checked to build for both
backends. Climate picks the biome mix; sixteen relief styles (plains, mountains, dunes, mesas,
canyons, craters, spires, volcanoes, karst, terraces…) give each biome its shape.

**Detail where it is visible.** Patches split by distance and by geometric error (estimated
from the CPU twin), so far ridges still get vertices; each level carries only the noise
octaves its grid can resolve, and the shader adds field-, patch- and grain-scale detail per
pixel with footprint-based fading. Cliffs show layered rock strata, coasts get beaches, and
liquids are shaded as water, ice, lava or acid.

**Light and air.** Single-scattering Rayleigh and Mie atmospheres (Chapman approximation, no
lookup tables), a drifting cloud deck that shades the ground, two-cascade sun shadows,
binary stars, moonlight and starlight at night, and exposure that adapts from noon to
midnight. Sunsets take their colours from the air they cross, and the twilight arch lingers after
them. Time-lapse gives every planet a day of about 15 seconds and slows down for dusk and dawn.

**Weather.** What drifts through the air — snow, rain, embers, spores, dust, petals, fireflies —
follows the biome underfoot. The particles live in a box that wraps around the camera, so a few
thousand of them fill the world.

**Plants are placed on the GPU.** A placement pass decides, for every cell of a grid around
the camera, whether one of 37 procedural plant and rock meshes grows there, using the same
biome mix as the ground; groves, thickets and clearings come from a low-frequency field.
Chunks are placed once, ahead of the camera, so nothing pops up in flight; a CPU twin of the rule
lists and culls the plants to draw. Instanced draws add wind, translucent leaves, night glow and
shadows.

## Performance

Lighthouse 12.8.2 on a production build served over HTTP/2 with gzip (mirroring Vercel), with
the galaxy loading automatically:

| Preset  | Performance | Accessibility | Best Practices | SEO | FCP   | LCP   | TBT  | CLS |
| ------- | ----------- | ------------- | -------------- | --- | ----- | ----- | ---- | --- |
| Mobile  | 100         | 100           | 100            | 100 | 1.0 s | 1.2 s | 0 ms | 0   |
| Desktop | 100         | 100           | 100            | 100 | 0.3 s | 0.3 s | 0 ms | 0   |

The renderer's ~167 KB (gzip) of worker code is fetched after `load` and never touches the
main thread, which is why it does not show up in blocking time. Only the shaders of the galaxy
itself compile before the first frame; star systems and planets follow behind it. Frames run at 60 fps while you
interact, fly or stand on a planet; an idle galaxy drops to 30 fps and an idle system to 45.
Nothing renders while paused, off screen or in a hidden tab, and the render scale drops when
frames run long. See [the performance notes](docs/performance.md).

## Blog

[The blog](https://eugene-draitsev.vercel.app/blog) covers things I actually run: a Telegram
bot that has been in the same group chats since 2015,
[the evaluation](https://eugene-draitsev.vercel.app/blog/agent-evals) that grew out of one abuse
request to its agent, an operations dashboard for robot mower fleets, and [Orb Knight](https://eugene-draitsev.vercel.app/blog/gamedevjs-2026) — a 3D
roguelite I built in 13 days with coding agents for Gamedev.js Jam 2026, which placed 6th in
Gameplay out of 495 entries. That post embeds live WebGL scenes straight from the game's
[Storybook](https://github.com/EugeneDraitsev/gamedevjs-2026), including the laser.

## Stack

- [SvelteKit](https://kit.svelte.dev/) with Svelte 5 runes, fully prerendered
- [TypeGPU](https://docs.swmansion.com/TypeGPU/) on WebGPU, with a WebGL2 fallback; WGSL
  shaders for the galaxy, star systems, terrain, atmosphere, water and plants
- [Tailwind CSS v4](https://tailwindcss.com/), themed after a JetBrains syntax palette
- Cloudflare Pages and Vercel

## Develop

```bash
bun install
bun run dev
```

Other scripts: `bun run lint` (Oxlint), `bun run format` (Oxfmt), `bun run check`
(svelte-check), `bun run test:unit` (world generation, terrain twin, quadtree and shader builds), `bun run test:e2e`
(production build plus Playwright), `bun run build` and `bun run preview`. `bun run verify` runs
the whole set, and GitHub Actions runs the same thing plus Chromium smoke tests on pull requests
and pushes to `main`.

The downloadable CV has its source here too: `bun run cv:pdf` renders
[cv/eugene-draitsev.html](cv/eugene-draitsev.html) to `static/eugene-draitsev.pdf` with headless
Chromium. Open the HTML in a browser to preview it; the Lato files come from `node_modules`.

Three notes on that toolchain.

SvelteKit 3 has no `svelte.config.js`: its options go to `sveltekit()` in `vite.config.ts`, and
`$lib` is `#lib`, resolved through the `imports` field of `package.json` with the file extension
written out. Use Node 22.19 or newer for Cloudflare builds. Vercel's analytics and speed-insights packages still
read the removed `$app/stores` in their `/sveltekit` entries, which throws on a deployed host only,
so [src/lib/insights.ts](src/lib/insights.ts) calls their generic injectors instead.

Oxlint and Oxfmt are the only linter and formatter here — ESLint and Prettier are gone. Oxlint
reads the `<script>` block of a `.svelte` file but not the template, so Svelte-specific template
rules are not enforced; `bun run check` still covers template types and the compiler's
accessibility warnings.

Type checking runs on **TypeScript 7**: `@typescript/native` is the 7.x compiler and `--tsgo`
tells svelte-check to use it. The `typescript@~6` devDependency next to it is not a leftover —
svelte-check refuses to start unless both are installed, so bumping `typescript` to 7 breaks
`bun run check` entirely. `bun update --latest` will try exactly that; re-pin it afterwards.

## Deploy

Pushing to `main` deploys independently to Cloudflare Pages and Vercel.
Pages runs `bun run build` with `CF_PAGES=1` and publishes `.svelte-kit/cloudflare/`
at [draitsau.dev](https://draitsau.dev/). The pages are prerendered and
`/api/github.json` runs as a Pages Function. Vercel keeps its own adapter and analytics.

- **Use Bun everywhere.** `bun.lock` is committed and CI installs with
  `bun install --frozen-lockfile`. `package-lock.json` stays ignored — an npm lockfile
  generated on Windows misses the Linux native bindings for rolldown and breaks the build.
- **Keep `adapter-auto` in the config, but keep `adapter-vercel` installed.** Pointing the
  config straight at `@sveltejs/adapter-vercel` cannot finish a local build on Windows
  because of symlink permissions in the functions output, so the config uses `adapter-auto`,
  which does nothing locally and picks the Vercel adapter in CI. The Vercel adapter still has
  to be a devDependency though: without it, `adapter-auto` shells out to `bun add` in the
  middle of the build, that install re-resolves the whole tree, and a CJS consumer ends up on
  the ESM-only `estree-walker@3` — `No "exports" main defined`, build dead.
