import { test, expect } from '@playwright/test';

test('the footer credits the map and links to the licenses',async({page,request})=>{
  await page.goto('/');
  const credit = page.locator('footer .foot-bar');
  await expect(credit.getByRole('link',{name:'© OpenMapTiles'})).toHaveAttribute('href','https://www.openmaptiles.org/');
  await expect(credit.getByRole('link',{name:'OpenStreetMap'})).toHaveAttribute('href','https://www.openstreetmap.org/copyright');
  const credits = await request.get(await page.getByRole('link',{name:'Credits and licenses'}).getAttribute('href') ?? '');
  expect(credits.headers()['content-type']).toContain('text/plain');
  const text = await credits.text();
  expect(text).toContain('Copyright (c) 2015, CartoDB Inc.');
  expect(text).toContain('/licenses.txt');
  // Written by the build, from the libraries that end up in the bundle.
  const licenses = await (await request.get('/licenses.txt')).text();
  for (const library of ['maplibre-gl','@lucide/svelte','svelte']) expect(licenses).toContain('## '+library+' - ');
});
