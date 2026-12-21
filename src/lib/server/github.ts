import { SITE_DATA } from '../constants.ts';
import { isGitHubRepository, type GitHubRepository } from '../types/github.ts';

export async function fetchRepositories(request: typeof fetch): Promise<GitHubRepository[]> {
  const url = `https://api.github.com/users/${SITE_DATA.githubUsername}/repos?type=owner&sort=updated&per_page=5&page=1`;
  const response = await request(url, {
    signal: AbortSignal.timeout(5000),
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'EugeneDraitsev-cv-sveltekit',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub API returned ${response.status}`);

  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error('GitHub API returned an unexpected payload');
  // Only keep the public fields displayed in the CV.
  return payload
    .filter(isGitHubRepository)
    .map(({ name, html_url, description, updated_at, stargazers_count }) => ({
      name,
      html_url,
      description,
      updated_at,
      stargazers_count,
    }));
}
