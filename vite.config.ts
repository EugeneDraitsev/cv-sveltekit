import { readFile } from 'node:fs/promises';
import { defineConfig, type Plugin } from 'vite';
import adapter from '@sveltejs/adapter-auto';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { squeezeShader, squeezeTemplates } from './src/lib/galaxy/gpu/squeeze.ts';
import { fetchRepositories } from './src/lib/server/github.ts';

// GitHub sometimes rate-limits shared Cloudflare IPs before a new isolate has a cache.
const githubFallback = process.env.CF_PAGES
  ? await fetchRepositories(fetch).catch((error) => {
      console.warn('Skipping GitHub snapshot', error);
      return [];
    })
  : [];

/** Shaders ship as text, which no minifier touches: drop their comments and indentation. */
const squeezeShaders = (): Plugin => ({
  name: 'squeeze-shaders',
  apply: 'build',
  enforce: 'pre',
  async load(id) {
    const [file, query] = id.split('?');
    if (query !== 'raw' || !file.endsWith('.wgsl')) return;
    this.addWatchFile(file);
    return `export default ${JSON.stringify(squeezeShader(await readFile(file, 'utf8')))}`;
  },
  transform(code, id) {
    if (/\/galaxy\/engine\/\w*[pP]rograms\.ts$/.test(id)) {
      return { code: squeezeTemplates(code), map: null };
    }
  },
});

export default defineConfig({
  define: { 'import.meta.env.GITHUB_FALLBACK': JSON.stringify(githubFallback) },
  plugins: [
    squeezeShaders(),
    tailwindcss(),
    sveltekit({
      // adapter-auto selects Cloudflare Pages or Vercel in CI and skips local builds.
      adapter: adapter(),
      preprocess: vitePreprocess(),
      // Inline the (small, tree-shaken) stylesheet into the HTML head so first paint
      // doesn't wait on a separate render-blocking CSS round-trip on slow connections.
      inlineStyleThreshold: 65_536,
    }),
  ],
  // The renderer runs as a module worker (see src/lib/galaxy/host.ts).
  worker: { format: 'es', plugins: () => [squeezeShaders()] },
});
