import { expect, test } from '@playwright/test';

test('direct pages expose useful titles and landmarks', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Eugene Draitsev | Senior Full-Stack Engineer · AI Agents');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('main')).toHaveAttribute('id', 'main-content');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://draitsau.dev/',
  );

  const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
  expect(JSON.parse(jsonLd ?? '{}')).toMatchObject({
    '@type': 'Person',
    name: 'Eugene Draitsev',
  });
});

test('search-engine discovery endpoints list the public routes', async ({ request }) => {
  const robots = await request.get('/robots.txt');
  await expect(robots).toBeOK();
  expect(await robots.text()).toContain('https://draitsau.dev/sitemap.xml');

  const sitemap = await request.get('/sitemap.xml');
  await expect(sitemap).toBeOK();
  const sitemapText = await sitemap.text();
  expect(sitemapText).toContain('/blog/gamedevjs-2026');
  expect(sitemapText).toContain('https://draitsau.dev/blog/agent-evals');
});

test('the galaxy starts on its own after load, without blocking the page', async ({
  page,
  request,
}) => {
  // Nothing renderer-related ships with the prerendered first paint…
  const html = await (await request.get('/')).text();
  expect(html).not.toContain('galaxy-canvas');

  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  // …then, once the main thread is idle, the hero mounts and hands its
  // canvas to the worker.
  await expect(page.locator('canvas.galaxy-canvas')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'About me' })).toBeVisible();
  expect(errors).toEqual([]);
});

for (const host of ['eugene-draitsev.vercel.app', 'draitsau.dev']) {
  test(`the app hydrates with the correct analytics on ${host}`, async ({
    page,
    context,
    baseURL,
  }) => {
    // Serve the local build under both production names without using the live sites.
    await context.route(`https://${host}/**`, async (route) => {
      const { pathname, search } = new URL(route.request().url());
      if (pathname.startsWith('/_vercel/')) {
        // The scripts Vercel serves on its own deployments.
        await route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
        return;
      }
      await route.fulfill({
        response: await route.fetch({ url: `${baseURL}${pathname}${search}` }),
      });
    });

    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`https://${host}/`);
    await expect(page.locator('canvas.galaxy-canvas')).toHaveCount(1, { timeout: 15_000 });
    const expected = host === 'draitsau.dev' ? 0 : 1;
    await expect(page.locator('script[src*="/_vercel/insights/"]')).toHaveCount(expected);
    await expect(page.locator('script[src*="/_vercel/speed-insights/"]')).toHaveCount(expected);
    await context.unrouteAll({ behavior: 'wait' });
    expect(errors).toEqual([]);
  });
}

test('client navigation restores route-specific titles', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Blog', exact: true }).click();
  await expect(page).toHaveTitle('Blog | Eugene Draitsev');

  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page).toHaveTitle('Eugene Draitsev | Senior Full-Stack Engineer · AI Agents');

  await page.getByRole('link', { name: 'About', exact: true }).click();
  await expect(page).toHaveTitle('About this site | Eugene Draitsev');
});

test('controls and blog cards have accessible names', async ({ page }) => {
  await page.goto('/blog');
  await expect(
    page.getByRole('link', {
      name: 'Read Telegram agent architecture: from commands to asynchronous workers',
    }),
  ).toBeVisible();
});

test('the full Lighthouse report is embedded, but deferred', async ({ page }) => {
  await page.goto('/about');
  const report = page.getByTitle(/Lighthouse report captured/i);
  await expect(report).toHaveAttribute('loading', 'lazy');

  await report.scrollIntoViewIfNeeded();
  await expect(report.contentFrame().locator('body')).toContainText('Performance');
});

test.describe('mobile first screen', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('opens on the profile, with the CV a tap away', async ({ page }) => {
    await page.goto('/');
    const heading = page.getByRole('heading', { level: 1, name: 'About me' });
    await expect(heading).toBeVisible();
    await expect(page.getByText('Eugene Draitsev').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download CV' })).toBeVisible();

    // The hero is decorative: the profile itself has to be on the first screen.
    const headingBox = await heading.boundingBox();
    expect(headingBox?.y).toBeLessThan(844);
  });
});
