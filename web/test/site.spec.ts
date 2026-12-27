import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('the page describes itself to search engines and link previews',async({request})=>{
  // Read as a crawler reads it: the HTML as served, with no script run.
  const html = await (await request.get('/')).text();
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  expect(description).toMatch(/^An independent record of how LA Metro/);
  expect(html).toContain(`<meta property="og:description" content="${description}"`);
});

test('crawlers and browsers get real files, not the homepage',async({request})=>{
  const robots = await request.get('/robots.txt');
  expect(robots.headers()['content-type']).toContain('text/plain');
  expect(await robots.text()).toBe('User-agent: *\nAllow: /\n');
  for (const [path,type] of [['/favicon.ico','image/'],['/apple-touch-icon.png','image/png']]) {
    expect((await request.get(path)).headers()['content-type']).toContain(type);
  }
  const icons = [...(await (await request.get('/')).text()).matchAll(/<link rel="(?:apple-touch-)?icon" href="([^"]+)"/g)];
  expect(icons).toHaveLength(3);
  for (const icon of icons) expect((await request.get(icon[1])).ok()).toBe(true);
});

test('the 404 page links home and the headers file keeps previews out of search',()=>{
  const built = (name:string)=>readFileSync(new URL('../build/'+name,import.meta.url),'utf8');
  expect(built('404.html')).toContain('<a href="/">Back to HowLate.LA</a>');
  // The preview server does not apply this file, so this checks that the rules ship, not that they work.
  for (const rule of [
    '/*\n  X-Frame-Options: DENY\n  Permissions-Policy: geolocation=(self), camera=(), microphone=()',
    '/_app/immutable/*\n  Cache-Control: public, max-age=31536000, immutable',
    'https://:project.pages.dev/*\n  X-Robots-Tag: noindex',
    'https://:version.:project.pages.dev/*\n  X-Robots-Tag: noindex',
  ]) expect(built('_headers')).toContain(rule);
});

test('the 404 page has the homepage\'s header, and only its logo links home',async({page})=>{
  await page.goto('/');
  const home = await page.getByRole('banner').boundingBox();
  await page.goto('/404.html');
  const link = page.locator('header a');
  await expect(link).toHaveAttribute('href','/');
  const logo = await page.locator('header img').boundingBox();
  expect(logo!.width).toBeGreaterThan(0);
  expect((await link.boundingBox())!.width).toBeCloseTo(logo!.width,1);
  expect((await page.getByRole('banner').boundingBox())!.height).toBe(home!.height);
});

test('the 404 page centers its message in the space under the header',async({page})=>{
  await page.goto('/404.html');
  const box = async(selector:string)=>(await page.locator(selector).boundingBox())!;
  const [header,heading,link] = [await box('header'),await box('h1'),await box('main a')];
  const view = page.viewportSize()!;
  // The link is only as wide as its text, so its middle is where the text sits.
  expect(link.x+link.width/2).toBeCloseTo(view.width/2,0);
  expect((heading.y+link.y+link.height)/2).toBeCloseTo((header.y+header.height+view.height)/2,0);
});
