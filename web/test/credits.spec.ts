import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';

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
    [/^(© )?OpenStreetMap( contributors)?$/,'https://www.openstreetmap.org/copyright'],
  ] as const) {
    const link = footer.locator('.foot-bar, .attribution').getByRole('link',{name,exact:true});
    await expect(link).toHaveAttribute('href',address);
    await expect(link).toHaveAttribute('target','_blank');
    await expect(link).toHaveAttribute('rel','noopener');
  }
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
  expect(terms).toContain('Attribution 4.0 International license (CC BY 4.0). Anyone may copy, share and adapt them for any purpose, including commercially.');
  expect(terms).toContain('credit "HowLate.LA" as the source. https://creativecommons.org/licenses/by/4.0/');
  // The license allows commercial use, so nothing on the page may say otherwise.
  expect(terms).not.toMatch(/non-?commercial|by-nc/i);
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

test('external links on every published page open in a new tab',async({page})=>{
  const build = new URL('../build/',import.meta.url);
  const pages = readdirSync(build,{recursive:true,encoding:'utf8'}).filter(name=>name.endsWith('.html'));
  expect(pages).toContain('index.html');
  const broken = await page.evaluate(files=>{
    const parser = new DOMParser();
    return files.flatMap(({name,html})=>{
      const doc = parser.parseFromString(html,'text/html');
      return [...doc.querySelectorAll<HTMLAnchorElement>('a[href]')]
        .filter(a=>/^(https?:)?\/\//i.test(a.getAttribute('href') ?? '') &&
          (a.target !== '_blank' || !a.relList.contains('noopener')))
        .map(a=>name+' '+a.href);
    });
  },pages.map(name=>({name,html:readFileSync(new URL(name,build),'utf8')})));
  expect(broken).toEqual([]);
});
