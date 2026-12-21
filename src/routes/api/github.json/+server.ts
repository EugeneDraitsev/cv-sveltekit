import type { RequestHandler } from '@sveltejs/kit';
import { fetchRepositories } from '#lib/server/github.ts';
import type { GitHubRepository } from '#lib/types/github.ts';

let cachedData: GitHubRepository[] | null = null;
let lastFetchTime = 0;
const REFRESH_INTERVAL = 60 * 60 * 1000;
const CACHE_CONTROL = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';

export const GET: RequestHandler = async ({ fetch }) => {
  const now = Date.now();

  if (!cachedData || now - lastFetchTime > REFRESH_INTERVAL) {
    try {
      cachedData = await fetchRepositories(fetch);
      lastFetchTime = now;
    } catch (error) {
      // Keep the last live result, or the build snapshot on a cold start.
      console.warn('Unable to refresh GitHub repositories', error);
    }
  }

  return Response.json(cachedData ?? import.meta.env.GITHUB_FALLBACK ?? [], {
    headers: {
      'Cache-Control': cachedData ? CACHE_CONTROL : 'public, max-age=60',
    },
  });
};
