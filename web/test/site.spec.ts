import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('the page describes itself to search engines and link previews',async({page})=>{
  await page.goto('/');
  const description = await page.locator('meta[name=description]').getAttribute('content');
  expect(description).toMatch(/^An independent record of how LA Metro/);
  expect(await page.locator('meta[property="og:description"]').getAttribute('content')).toBe(description);
});

test('crawlers and browsers get real files, not the homepage',async({request})=>{
  const robots = await request.get('/robots.txt');
  expect(robots.headers()['content-type']).toContain('text/plain');
  expect(await robots.text()).toBe('User-agent: *\nAllow: /\n');
  for (const [path,type] of [['/favicon.ico','image/'],['/apple-touch-icon.png','image/png']]) {
    expect((await request.get(path)).headers()['content-type']).toContain(type);
  }
  for (const icon of await (await request.get('/')).text().then(html=>[...html.matchAll(/<link rel="(?:apple-touch-)?icon" href="([^"]+)"/g)])) {
    expect((await request.get(icon[1])).ok()).toBe(true);
  }
});

test('the 404 page links home and the headers file keeps previews out of search',()=>{
  const built = (name:string)=>readFileSync(new URL('../build/'+name,import.meta.url),'utf8');
  expect(built('404.html')).toContain('<a href="/">Back to HowLate.LA</a>');
  expect(built('_headers')).toContain('https://:project.pages.dev/*\n  X-Robots-Tag: noindex');
});
