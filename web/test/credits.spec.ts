import { test, expect } from '@playwright/test';

// What the two files of maplibre-gl 6.23 have compiled into them, by their source maps.
const insideMapLibre = [
  '@mapbox/point-geometry','@mapbox/tiny-sdf','@mapbox/unitbezier','@mapbox/vector-tile','@maplibre/geojson-vt',
  '@maplibre/maplibre-gl-style-spec','@maplibre/mlt','@maplibre/vt-pbf','bidi-js','earcut','gl-matrix','kdbush',
  'murmurhash-js','pbf','potpack','quickselect','tinyqueue','zustand',
];

test('the footer credits the map and links to the credits',async({page,request})=>{
  await page.goto('/');
  const footer = page.locator('footer');
  for (const [name,address] of [
    ['OpenFreeMap','https://openfreemap.org'],
    ['© OpenMapTiles','https://www.openmaptiles.org/'],
    ['OpenStreetMap','https://www.openstreetmap.org/copyright'],
  ]) await expect(footer.locator('.foot-bar').getByRole('link',{name,exact:true})).toHaveAttribute('href',address);
  const credits = await request.get(await footer.getByRole('link',{name:'Credits and licenses'}).getAttribute('href') ?? '');
  expect(credits.ok()).toBe(true);
  expect(credits.headers()['content-type']).toContain('text/plain');
  const text = await credits.text();
  // The style's licenses ask for both notices and for changes to be stated.
  expect(text).toContain('Map style: Positron, changed for this site.');
  expect(text).toContain('Copyright (c) 2015, CartoDB Inc.');
  expect(text).toContain('Copyright (c) 2023 Zsolt Ero');
  // The highway shields are OSM Bright's, which carries a notice of its own.
  expect(text).toContain('Copyright (c) 2014, Mapbox.');
  // The terms for reusing the published data, read without the line breaks.
  const terms = text.replace(/\s+/g,' ');
  // The license's address comes straight after the license, and what HowLate.LA allows beyond it comes after that.
  expect(terms).toContain('license (CC BY-NC 4.0). Credit "HowLate.LA" as the source. https://creativecommons.org/licenses/by-nc/4.0/ Reporting and research are welcome. Separately from that license,');
  expect(terms).toContain('commercial ones included');
  expect(terms).toContain('Selling the data itself is not permitted.');
  expect(terms).toContain("remains LA Metro's under its terms. https://developer.metro.net/terms-conditions/ Live vehicle positions on the map are not covered");
  expect(text.trimEnd()).toMatch(/\/licenses\.txt\.$/);
});

test('every library that reaches the site has its license published',async({request})=>{
  const list = await request.get('/licenses.txt');
  expect(list.ok()).toBe(true);
  expect(list.headers()['content-type']).toContain('text/plain');
  // A heading alone is not a notice: Vite writes one even for a package with no license file.
  const notices = new Map((await list.text()).split(/^## /m).slice(1).map(notice=>[notice.split(/ - | \(/)[0],notice]));
  for (const library of ['@lucide/svelte','@sveltejs/kit','devalue','maplibre-gl','svelte','vite',...insideMapLibre])
    expect(notices.get(library),library).toMatch(/copyright/i);
});
