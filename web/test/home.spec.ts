import { test, expect, type Page } from '@playwright/test';
import { readdirSync } from 'node:fs';
import routes from '../src/routes.json' with { type:'json' };
import { routeHref } from '../src/routes/pages';
import { bus, delay, rail, status, week } from './reportFixture';

async function publish(page:Page,network:object) {
  // The map is not under test, so its tiles stay off the network.
  await page.route(/openfreemap/,r=>r.abort());
  await page.route('https://data.howlate.la/site/**',r=>{
    const name = new URL(r.request().url()).pathname.split('/').pop();
    return r.fulfill({json:name==='current.json' ? {run:'R1-a'} : name==='status.json' ? status : network});
  });
}

test('the weekly chart shows the published days and marks partial ones',async({page})=>{
  await publish(page,{bus:{all:bus},rail:{all:rail},week:week({
    1:{bus:{med:600,n:280,est:20,sched:1000}}, 3:{bus:delay(null),rail:delay(null)},
  })});
  await page.goto('/');
  const chart = page.locator('#this-week');
  await expect(chart).toContainText('Dec 27 to Jan 2, 2027');
  await expect(chart).toContainText('Trains were closer to schedule on 5 of the 5 days with enough data');
  await expect(chart.locator('.reading')).toContainText('Jan 2');
  await expect(chart.locator('.reading')).toContainText('1m 46s late');
  await expect(chart).toContainText('We measured 900 bus arrivals (90% of scheduled) and 90 rail arrivals (90% of scheduled).');

  await chart.getByRole('button',{name:/^Dec 28, bus 10m late, rail 51s late, partial data$/}).click();
  await expect(chart).toContainText('We measured 280 bus arrivals (28% of scheduled)');
  await expect(chart).toContainText('20 bus arrivals are estimated between location reports.');
  await expect(chart).toContainText('Faded points cover less than 75% of scheduled arrivals');
  await expect(chart.locator('button i.partial')).toHaveCount(1);

  await chart.getByRole('button',{name:/^Dec 30, bus No data, rail No data$/}).click();
  await expect(chart).toContainText('We measured no bus arrivals and no rail arrivals.');
  await expect(chart.locator('button i')).toHaveCount(12);
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
});

test('a report without a week shows its totals and invents no weekly delays',async({page})=>{
  // Rounded shares can add up to 100.1. Each grid still has 100 dots.
  await publish(page,{bus:{all:bus},rail:{all:{...rail,ontime:83.4}}});
  await page.goto('/');
  await expect(page.locator('#how-late')).toContainText('60.6%');
  await expect(page.locator('#how-late')).toContainText('Median arrival 1m 15s late');
  await expect(page.locator('#how-late .dots i')).toHaveCount(200);
  await expect(page.locator('#on-time-note')).toContainText('first stop of each trip. Some bus arrivals are estimated');
  await expect(page.locator('#this-week')).toContainText('Weekly delays are unavailable right now.');
  await expect(page.locator('#this-week .trend')).toHaveCount(0);
  for (const id of ['#how-late','#this-week']) await expect(page.locator(id)).not.toContainText(/sample|simulated/i);
});

test('loading and a failed report are shown, and trying again recovers both sections',async({page})=>{
  await publish(page,{bus:{all:bus},rail:{all:rail},week:week()});
  let release = ()=>{};
  const held = new Promise<void>(resolve=>release = resolve);
  await page.route('**/site/current.json',async r=>{ await held; await r.abort(); },{times:1});
  await page.goto('/');
  await expect(page.locator('#how-late').getByRole('status')).toContainText('Loading Metro arrivals');
  await expect(page.locator('#this-week').getByRole('status')).toContainText('Loading Weekly delays');
  release();
  await expect(page.locator('#how-late')).toContainText('Could not load the latest Metro data.');
  await page.locator('#this-week').getByRole('button',{name:'Try again'}).click();
  await expect(page.locator('#how-late')).toContainText('60.6%');
  await expect(page.locator('#this-week .trend')).toBeVisible();
});

test('the build has a page for every listed route and no others',()=>{
  const built = readdirSync(new URL('../build/routes',import.meta.url)).map(file=>'/routes/'+file.replace('.html',''));
  expect(built.sort()).toEqual(routes.map(route=>routeHref(route.line)).sort());
});

test('search and the route directory both lead to the line page',async({page})=>{
  await publish(page,{bus:{all:bus},rail:{all:rail},week:week()});
  await page.goto('/');
  // The report loads only after the page is interactive.
  await expect(page.locator('#this-week .trend')).toBeVisible();
  await page.getByRole('button',{name:'Browse all routes'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'E Line',exact:true}).click();
  await expect(page.getByRole('button',{name:'Search Metro lines'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/routes\/804$/);

  await page.goBack();
  const search = page.getByRole('combobox');
  await search.fill('bus 720');
  await expect(search).toHaveValue('Bus 720');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/routes\/720$/);
  await expect(page.getByRole('heading',{level:1})).toHaveText('Line 720');
});

test('a partial search on a phone keeps its label for screen readers and its space for typing',async({page})=>{
  await publish(page,{bus:{all:bus},rail:{all:rail},week:week()});
  await page.setViewportSize({width:320,height:720});
  await page.goto('/');
  await expect(page.locator('#this-week .trend')).toBeVisible();
  const search = page.getByRole('combobox',{name:'Find a line',exact:true});
  await search.fill('Wilshire');
  await expect(page.getByRole('button',{name:'Clear search'})).toBeVisible();
  await expect(search).toBeVisible();
  expect((await page.locator('#line-label').boundingBox())!.width).toBe(1);
});

test('a loop route shows its own title and is still found by its streets',async({page})=>{
  await publish(page,{bus:{all:bus},rail:{all:rail},week:week()});
  await page.goto('/');
  await expect(page.locator('#this-week .trend')).toBeVisible();
  const search = page.getByRole('combobox');
  for (const [query,title] of [['Huntington Park via Vernon','Huntington Park Shuttle'],['Lincoln Ave','Pasadena – Altadena']]) {
    await search.fill(query);
    await expect(page.getByRole('option').filter({hasText:title})).toBeVisible();
  }
});

test('placeholder pages open directly, and refresh and Back show the page in the address',async({page,request})=>{
  // The HTML as served, before any script runs.
  expect(await (await request.get('/routes/804')).text()).toMatch(/<h1[^>]*>E Line<\/h1>/);
  expect((await request.get('/routes/99999')).status()).toBe(404);

  await publish(page,{bus:{all:bus},rail:{all:rail},week:week()});
  const heading = page.getByRole('heading',{level:1});
  await page.goto('/');
  await page.locator('#site-nav').getByRole('link',{name:'Routes'}).click();
  await page.getByLabel(/^Find a line/).fill('720');
  await page.getByRole('link',{name:/^720/}).click();
  await expect(heading).toHaveText('Line 720');
  await expect(page).toHaveURL(/\/routes\/720$/);

  // Hold the page's code on its way in, so Back lands before SvelteKit listens for it.
  // SvelteKit fills in a missing history state in the same step that it reads the address.
  await page.evaluate(()=>history.replaceState(null,''));
  let release = ()=>{};
  const holding = new Promise<void>(resolve=>release = resolve);
  await page.route('**/_app/immutable/nodes/*.js',async r=>{ await holding; await r.continue(); });
  await page.reload({waitUntil:'commit'});
  await expect(heading).toHaveText('Line 720');
  await page.waitForFunction(()=>history.state !== null);
  await page.evaluate(()=>history.back());
  release();
  await expect(page).toHaveURL(/\/routes$/);
  await expect(heading).toHaveText('Routes');
  await expect(page).toHaveTitle('Routes | HowLate.LA');

  await page.goBack();
  await expect(heading).toHaveText('How late isLA Metro?');
  await expect(page.locator('#this-week .trend')).toBeVisible();
});

test('the information pages open directly and from the homepage',async({page,request})=>{
  await publish(page,{bus:{all:bus},rail:{all:rail},week:week()});
  await page.goto('/');
  for (const [path,title] of [['/data','Data & Methods'],['/about','About']]) {
    const html = await (await request.get(path)).text();
    expect(html).toContain('<h1');
    expect(html).not.toContain('Page preview');
    await page.locator('header').getByRole('link',{name:title}).click();
    await expect(page).toHaveTitle(title+' | HowLate.LA');
    await expect(page.locator('header [aria-current="page"]')).toHaveText(title);
    await expect(page.getByRole('heading',{level:1})).toHaveCount(1);
    await page.setViewportSize({width:320,height:740});
    await page.reload();
    await expect(page).toHaveTitle(title+' | HowLate.LA');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
    await page.setViewportSize({width:1280,height:800});
  }
  await page.goBack();
  await expect(page).toHaveTitle('Data & Methods | HowLate.LA');
});

test('the on-time window includes both endpoints to the second',async({page})=>{
  await publish(page,{});
  await page.goto('/data');
  await expect(page.locator('a[href$="/network.json"]')).toBeVisible();
  const arrival = page.getByRole('slider');
  await expect(arrival).toHaveAttribute('aria-valuetext','8:05:00 a.m., On time');
  await page.getByRole('button',{name:'One second later'}).click();
  await expect(arrival).toHaveAttribute('aria-valuetext','8:05:01 a.m., Late');
  await arrival.press('ArrowLeft');
  await expect(arrival).toHaveAttribute('aria-valuetext','8:05:00 a.m., On time');
  // Five Page Downs move halfway across the twelve-minute scale.
  for (let i=0; i<5; i++) await arrival.press('PageDown');
  await expect(arrival).toHaveAttribute('aria-valuetext','7:59:00 a.m., On time');
  await arrival.press('ArrowLeft');
  await expect(arrival).toHaveAttribute('aria-valuetext','7:58:59 a.m., Early');
});

test('Methods links only to a valid published run',async({page})=>{
  await publish(page,{});
  await page.goto('/data');
  const report = page.locator('a[href$="/network.json"]');
  await expect(report).toHaveAttribute('href','https://data.howlate.la/site/runs/R1-a/network.json');
  await expect(report).toHaveAttribute('target','_blank');
  await expect(report).toHaveAttribute('rel','noopener');
  await page.getByText('How to read the report').click();
  await expect(page.getByText('service_date',{exact:true})).toBeVisible();
  await page.getByText('How to get the latest report automatically').click();
  await expect(page.getByText('https://data.howlate.la/site/runs/{run}/network.json')).toBeVisible();
  await page.route('**/current.json',r=>r.fulfill({json:{run:'../other'}}));
  await page.reload();
  await expect(page.getByRole('status').filter({hasText:/couldn’t/})).toBeVisible();
  await expect(report).toHaveCount(0);
  await expect(page.getByRole('slider')).toBeEnabled();
});

test('riders can dismiss the mobile menu and switch pages by keyboard',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await publish(page,{});
  await page.goto('/about');
  const menu = page.getByRole('button',{name:'Open menu'});
  await expect(async()=>{
    await menu.press('Enter',{timeout:500});
    await expect(page.locator('#site-nav')).toBeVisible({timeout:500});
  }).toPass();
  await page.keyboard.press('Tab');
  await expect(page.locator('#site-nav a').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await menu.press('Enter');
  await page.locator('#site-nav').getByText('Data & Methods').press('Enter');
  await expect(page.getByRole('slider')).toBeVisible();
  await expect(menu).toHaveAttribute('aria-expanded','false');
});

test('About links the byline and both ways to reach the author',async({page})=>{
  await page.goto('/about');
  const letter = page.getByRole('main');
  await expect(letter.getByRole('link',{name:/Asarel Castellanos/})).toHaveAttribute('href',/^https:\/\/(www\.)?asarelcastellanos\.com\/?$/);
  await expect(letter.getByRole('link',{name:'@asarelathome on X (Twitter)',exact:true})).toHaveAttribute('href','https://x.com/asarelathome');
  await expect(letter.locator('a[href="mailto:asarelc@gmail.com"]')).toBeVisible();
});

test('About fits a desktop screen between navigation and footer',async({page})=>{
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/about');
  const main = page.getByRole('main');
  await main.evaluate(el=>el.scrollIntoView());
  await expect(main).toBeInViewport({ratio:1});
  await expect(page.getByRole('banner')).not.toBeInViewport({ratio:0.01});
  await expect(page.getByRole('contentinfo')).not.toBeInViewport({ratio:0.01});
  for (const href of ['https://ccatsform.metro.net/customercomments','https://lacity.gov/neighborhoodinfo','https://mayor.lacity.gov/contact']) {
    await expect(main.locator('a[href="'+href+'"]')).toBeVisible();
  }
});

test('About keeps the letter open while readers explore its links',async({page})=>{
  await publish(page,{});
  await page.goto('/about');
  const main = page.getByRole('main');
  await expect(main.locator('a:not([target="_blank"][rel~="noopener"])')).toHaveCount(0);
  const opened = page.waitForEvent('popup');
  await main.locator('a[href="/data"]').click();
  const methods = await opened;
  await expect(methods.getByRole('slider')).toBeVisible();
  await expect(page).toHaveURL(/\/about$/);
  await methods.close();
});

test('Methods estimates a bus arrival by distance between two reports',async({page})=>{
  await publish(page,{});
  await page.goto('/data');
  await expect(page.locator('a[href$="/network.json"]')).toBeVisible();
  const example = page.getByRole('figure').filter({has:page.getByRole('button',{name:'25%'})});
  await expect(example).toContainText('8:01:00');
  for (const [distance,time] of [['25%','8:00:30'],['75%','8:01:30'],['50%','8:01:00']]) {
    await example.getByRole('button',{name:distance}).click();
    await expect(example.getByRole('status')).toContainText(time);
  }
  for (const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:800});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
});

test('Line 33 opens at Figueroa and returns there from any timepoint',async({page})=>{
  await publish(page,{});
  await page.goto('/data');
  const comparison = page.getByRole('figure').filter({hasText:/Line\s33/});
  const rows = comparison.locator('tbody tr');
  await expect(rows).toHaveCount(81);
  await expect(comparison.getByText('Timepoint',{exact:true})).toHaveCount(7);
  const jump = comparison.getByRole('combobox');
  const back = comparison.getByRole('button',{name:'Back to Figueroa'});
  const trip = comparison.getByRole('region');
  await expect.poll(()=>trip.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:900});
    await trip.evaluate(el=>window.scrollBy(0,el.getBoundingClientRect().top+50));
    await expect(jump).toBeInViewport({ratio:1});
    await expect(comparison.getByText('Recorded',{exact:true}).first()).toBeInViewport({ratio:1});
    await back.click();
    await expect(rows.nth(14)).toBeInViewport();
    await expect(rows.nth(21)).toBeInViewport();
    await jump.selectOption({label:'5th / Santa Monica'});
    await expect(rows.last()).toBeInViewport();
    await trip.focus();
    await trip.press('Home');
    await expect(rows.first()).toBeInViewport();
    await back.click();
    await expect(rows.nth(14)).toBeInViewport();
    await expect(rows.first()).not.toBeInViewport();
  }
  await expect(comparison.getByRole('row',{name:/Figueroa/})).toContainText('8:07:04');
  await expect(comparison.getByRole('row',{name:/Vermont/})).toContainText('8:11:04');
  await expect(comparison).toContainText('1 of 1 on time');
  await expect(comparison).toContainText('6 of 8 on time');
  await expect(comparison).toContainText('75%');
});
