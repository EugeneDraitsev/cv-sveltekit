import { defineConfig } from 'vite';
import adapter from '@sveltejs/adapter-auto';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { fetchRepositories } from './src/lib/server/github.ts';

// GitHub sometimes rate-limits shared Cloudflare IPs before a new isolate has a cache.
const githubFallback = process.env.CF_PAGES
  ? await fetchRepositories(fetch).catch((error) => {
      console.warn('Skipping GitHub snapshot', error);
      return [];
    })
  : [];

export default defineConfig({
  define: { 'import.meta.env.GITHUB_FALLBACK': JSON.stringify(githubFallback) },
  plugins: [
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
  worker: { format: 'es' },
});
