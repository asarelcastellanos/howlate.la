import { test, expect, type Locator, type Page } from '@playwright/test';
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

// Whether every row sits whole between the pinned headings and the end of the scroll area.
async function clear(rows:Locator) {
  return rows.evaluateAll(list=>{
    const trip = list[0].closest('[role=region]')!;
    const area = trip.getBoundingClientRect();
    const headings = trip.previousElementSibling!.getBoundingClientRect();
    const top = Math.max(area.top,headings.bottom,0), bottom = Math.min(area.bottom,innerHeight);
    return list.every(row=>{
      const box = row.getBoundingClientRect();
      return box.top >= top-1 && box.bottom <= bottom+1;
    });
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
  await page.getByRole('link',{name:'HowLate.LA home'}).click();
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByRole('heading',{level:1})).toHaveText('How late isLA Metro?');
});

test('the information pages describe themselves in the HTML as served',async({request})=>{
  for (const [path,title,summary] of [
    ['/data','Data &amp; Methods',/^Try an example arrival/],
    ['/about','About',/^Why I built HowLate\.LA/],
  ] as const) {
    const html = await (await request.get(path)).text();
    expect(html).toContain(`<title>${title} | HowLate.LA</title>`);
    expect(html.match(/<link rel="canonical"[^>]*>/g)).toEqual([expect.stringContaining(`href="https://howlate.la${path}"`)]);
    expect(html).toContain(`<meta property="og:url" content="https://howlate.la${path}"`);
    expect(html).toContain(`<meta property="og:title" content="${title} | HowLate.LA"`);
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
    expect(description).toMatch(summary);
    expect(html).toContain(`<meta property="og:description" content="${description}"`);
  }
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

test('the arrival example shows signed delays and stops at both ends of its scale',async({page})=>{
  await publish(page,{});
  await page.goto('/data');
  await expect(page.locator('a[href$="/network.json"]')).toBeVisible();
  const arrival = page.getByRole('slider');
  const reading = page.locator('output');
  const earlier = page.getByRole('button',{name:'One second earlier'});
  const later = page.getByRole('button',{name:'One second later'});
  await expect(reading).toHaveText(/8:05:00\s*On time\s*\+5m 00s/);
  await earlier.click();
  await expect(reading).toHaveText(/8:04:59\s*On time\s*\+4m 59s/);
  await arrival.press('Home');
  await expect(reading).toHaveText(/7:56:00\s*Early\s*−4m 00s/);
  await expect(earlier).toBeDisabled();
  await later.click();
  await expect(reading).toHaveText(/7:56:01\s*Early\s*−3m 59s/);
  await expect(earlier).toBeEnabled();
  await arrival.press('End');
  await expect(reading).toHaveText(/8:08:00\s*Late\s*\+8m 00s/);
  await expect(later).toBeDisabled();
  await expect(earlier).toBeEnabled();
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

test('Methods stays usable when the report fails and recovers on reload',async({page})=>{
  await publish(page,{});
  await page.route('**/current.json',r=>r.fulfill({status:503,json:{run:'R1-a'}}));
  await page.goto('/data');
  const failure = page.getByText('We couldn’t load the latest report link. Try reloading this page.');
  await expect(failure).toBeVisible();
  const left = (paragraph:Locator)=>paragraph.evaluate(element=>{
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().left;
  });
  expect(await left(failure)).toBeCloseTo(await left(page.getByText('Our daily network report includes')),0);
  await page.getByRole('button',{name:'One second later'}).click();
  await expect(page.locator('output')).toContainText('8:05:01');
  await page.getByText('How to read the report').click();
  await expect(page.getByText('service_date',{exact:true})).toBeVisible();

  await page.unroute('**/current.json');
  await page.reload();
  await expect(page.locator('a[href$="/network.json"]')).toBeVisible();
  await expect(failure).toHaveCount(0);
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

test('Back and Forward close an open mobile menu',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await publish(page,{});
  await page.goto('/data');
  await expect(page.locator('a[href$="/network.json"]')).toBeVisible();
  const toggle = page.locator('button[aria-controls="site-nav"]');
  const nav = page.locator('#site-nav');
  await toggle.click();
  await nav.getByRole('link',{name:'About'}).click();
  await expect(page).toHaveTitle('About | HowLate.LA');
  for (const [move,title] of [['goBack','Data & Methods'],['goForward','About']] as const) {
    await toggle.click();
    await expect(nav).toBeVisible();
    await page[move]();
    await expect(page).toHaveTitle(title+' | HowLate.LA');
    await expect(nav).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded','false');
  }
});

test('the information pages animate the menu and footer unless motion is reduced',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await publish(page,{});
  const animation = (selector:string)=>page.locator(selector).first().evaluate(element=>getComputedStyle(element).animationName);
  for (const path of ['/data','/about']) {
    for (const reducedMotion of ['no-preference','reduce'] as const) {
      const moves = reducedMotion === 'no-preference';
      await page.emulateMedia({reducedMotion});
      await page.goto(path);
      const nav = page.locator('#site-nav');
      await expect(async()=>{
        await page.getByRole('button',{name:'Open menu'}).click({timeout:500});
        await expect(nav).toBeVisible({timeout:500});
      }).toPass();
      expect(await animation('#site-nav')).toBe(moves ? 'control-arrive' : 'none');
      await page.keyboard.press('Escape');
      await page.locator('#sources').scrollIntoViewIfNeeded();
      await page.evaluate(()=>window.scrollTo({top:document.body.scrollHeight,behavior:'instant'}));
      await expect.poll(()=>animation('#sources > div')).toBe(moves ? 'footer-arrive' : 'none');
    }
  }
});

test('About links the byline and both ways to reach the author',async({page})=>{
  await page.goto('/about');
  const letter = page.getByRole('main');
  await expect(letter.getByRole('link',{name:/Asarel Castellanos/})).toHaveAttribute('href',/^https:\/\/(www\.)?asarelcastellanos\.com\/?$/);
  await expect(letter.getByRole('link',{name:'@asarelathome on X (Twitter)',exact:true})).toHaveAttribute('href','https://x.com/asarelathome');
  const email = letter.getByRole('link',{name:'asarelc@gmail.com',exact:true});
  await expect(email).toHaveAttribute('href','mailto:asarelc@gmail.com');
  // A new tab for an email address stays blank.
  await expect(email).not.toHaveAttribute('target');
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
  await expect(main.locator('a[target="_blank"][rel~="noopener"]')).toHaveCount(8);
  await expect(main.locator('a:not([href^="mailto:"]):not([target="_blank"][rel~="noopener"])')).toHaveCount(0);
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
    await expect(example.getByRole('button',{pressed:true})).toHaveText(distance);
    for (const width of [320,390,768,1280]) {
      await page.setViewportSize({width,height:800});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      // Text past the left edge does not widen the page, so check where the label sits.
      const label = (await example.getByText('Your stop (estimate)').boundingBox())!;
      expect(label.x,`${distance} at ${width}`).toBeGreaterThanOrEqual(0);
      expect(label.x+label.width,`${distance} at ${width}`).toBeLessThanOrEqual(width);
    }
  }
});

async function line33(page:Page) {
  await publish(page,{});
  await page.goto('/data');
  const comparison = page.getByRole('figure').filter({hasText:/Line\s33/});
  const trip = comparison.getByRole('region');
  await expect.poll(()=>trip.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  return {
    comparison, trip,
    rows:comparison.locator('tbody tr'),
    highlighted:comparison.getByRole('row',{name:/Highlighted/}),
    jump:comparison.getByRole('combobox',{name:'Jump to a timepoint'}),
    back:comparison.getByRole('button',{name:'Back to Figueroa'}),
    status:comparison.getByRole('status'),
  };
}

// Starts a jump to the last stop from the keyboard's place in the menu, and returns while it is still moving.
async function glide(trip:Locator,jump:Locator) {
  const start = await trip.evaluate(el=>el.scrollTop);
  await jump.focus();
  await jump.selectOption({label:'5th / Santa Monica'});
  await expect.poll(()=>trip.evaluate(el=>el.scrollTop),{intervals:[10]}).toBeGreaterThan(start+20);
}

// Scrolls the page until the pinned controls cover the first rows on show.
async function cover(trip:Locator) {
  await trip.evaluate(el=>window.scrollBy(0,el.parentElement!.getBoundingClientRect().top+120));
  await expect.poll(()=>covered(trip)).toBeGreaterThan(100);
}

const covered = (trip:Locator) => trip.evaluate(el=>
  el.previousElementSibling!.getBoundingClientRect().bottom-el.getBoundingClientRect().top);

for (const view of [{width:320,height:568},{width:390,height:844},{width:1280,height:720}]) {
  test(`every Line 33 timepoint clears the pinned headings at ${view.width}x${view.height}`,async({page})=>{
    await page.setViewportSize(view);
    const {comparison,trip,rows,highlighted,jump,back,status} = await line33(page);
    await expect(rows).toHaveCount(81);
    await expect(comparison.getByText('Timepoint',{exact:true})).toHaveCount(7);
    await trip.scrollIntoViewIfNeeded();
    await expect.poll(()=>clear(highlighted)).toBe(true);

    const timepoints = ['Patsaouras Transit Plaza','Spring / 7th','Venice / Vermont','Venice / La Brea','Venice / Robertson','Main / Sunset','5th / Santa Monica'];
    await expect(jump.locator('option:enabled')).toHaveText(timepoints);
    for (const name of timepoints) {
      await jump.selectOption({label:name});
      await expect(jump.locator('option:checked')).toHaveText(name);
      await expect(status).toHaveText('Showing '+name);
      await expect.poll(()=>clear(rows.filter({hasText:name})),name).toBe(true);
    }
    // Scrolling away clears the choice, so the same timepoint can be picked again.
    await trip.press('Home');
    await expect(jump).toHaveValue('');
    await expect(status).toBeEmpty();
    await jump.selectOption({label:'5th / Santa Monica'});
    await expect.poll(()=>clear(rows.last())).toBe(true);

    await back.click();
    await expect(jump).toHaveValue('');
    await expect(status).toHaveText('Showing Venice / Figueroa');
    await expect(highlighted).toHaveCount(8);
    await expect(highlighted.first()).toContainText('Venice / Figueroa');
    await expect(highlighted.last()).toContainText('Venice / Vermont');
    await expect.poll(()=>clear(highlighted)).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(view.width);
  });
}

for (const view of [{width:320,height:568},{width:1280,height:720}]) {
  test(`a Line 33 jump survives keyboard focus moving to the table at ${view.width}x${view.height}`,async({page})=>{
    await page.setViewportSize(view);
    const {trip,rows,jump,status} = await line33(page);
    await glide(trip,jump);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(trip).toBeFocused();
    expect(await clear(rows.last()),'the jump was still under way').toBe(false);
    await expect.poll(()=>clear(rows.last())).toBe(true);
    await expect(jump.locator('option:checked')).toHaveText('5th / Santa Monica');
    await expect(status).toHaveText('Showing 5th / Santa Monica');
  });
}

test('a Line 33 jump cancelled before it moves can be picked again',async({page})=>{
  const {trip,rows,jump,status} = await line33(page);
  await jump.evaluate((select:HTMLSelectElement)=>{
    const trip = select.closest('figure')!.querySelector('[role=region]')!;
    select.value = [...select.options].find(option=>option.text === '5th / Santa Monica')!.value;
    select.dispatchEvent(new Event('change',{bubbles:true}));
    trip.scrollTo({top:trip.scrollTop,behavior:'instant'});
  });
  await expect(status).toHaveText('Showing 5th / Santa Monica');
  await expect(jump).toHaveValue('');
  await expect(status).toBeEmpty();
  expect(await trip.evaluate(el=>el.scrollTop)).toBeLessThan(1000);
  await jump.selectOption({label:'5th / Santa Monica'});
  await expect.poll(()=>clear(rows.last())).toBe(true);
});

test('Line 33 keeps a choice through a click, a key and a resize, and clears it on a real scroll',async({page})=>{
  const {trip,rows,jump,status} = await line33(page);
  const laBrea = rows.filter({hasText:'Venice / La Brea'});
  await jump.selectOption({label:'Venice / La Brea'});
  await expect.poll(()=>clear(laBrea)).toBe(true);
  await laBrea.click();
  await page.keyboard.press('Shift');
  // Narrow enough to wrap the stop names, which moves every row.
  const before = await trip.evaluate(el=>el.scrollTop);
  await page.setViewportSize({width:320,height:720});
  await expect.poll(()=>trip.evaluate(el=>el.scrollTop)).not.toBe(before);
  // The page above the table wraps too, so compare the row with the table instead of the screen.
  await expect.poll(()=>laBrea.evaluate((row:HTMLTableRowElement)=>
    Math.abs(row.offsetTop-row.closest('[role=region]')!.scrollTop))).toBeLessThanOrEqual(1);
  // Long enough for a wrongly cleared choice to show.
  await page.waitForTimeout(600);
  await expect(status).toHaveText('Showing Venice / La Brea');
  await expect(jump.locator('option:checked')).toHaveText('Venice / La Brea');

  await trip.hover();
  await page.mouse.wheel(0,300);
  await expect(jump).toHaveValue('');
  await expect(status).toBeEmpty();
  await jump.selectOption({label:'Venice / La Brea'});
  await expect.poll(()=>clear(laBrea)).toBe(true);
  await expect(status).toHaveText('Showing Venice / La Brea');
});

test('leaving the page as a Line 33 jump resumes raises no error',async({page})=>{
  const errors:string[] = [];
  page.on('pageerror',error=>errors.push(error.message));
  const {trip,jump} = await line33(page);
  await glide(trip,jump);
  await trip.evaluate(el=>el.addEventListener('focus',()=>
    document.querySelector<HTMLAnchorElement>('header a[href="/about"]')!.click()));
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page).toHaveURL(/\/about$/);
  await expect(trip).toHaveCount(0);
  await page.waitForTimeout(200);
  expect(errors).toEqual([]);
});

test('keyboard focus does not bring back a Line 33 jump the reader scrolled away from',async({page})=>{
  const {trip,rows,jump,status} = await line33(page);
  const top = () => trip.evaluate(el=>el.scrollTop);
  await trip.scrollIntoViewIfNeeded();
  await trip.hover();

  await jump.focus();
  await jump.selectOption({label:'Venice / La Brea'});
  await expect.poll(()=>clear(rows.filter({hasText:'Venice / La Brea'}))).toBe(true);
  await page.waitForTimeout(600);
  const laBrea = await top();
  await page.mouse.wheel(0,400);
  await expect.poll(top,{intervals:[10]}).toBeGreaterThan(laBrea+20);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(trip).toBeFocused();
  await page.waitForTimeout(800);
  expect(await top()).toBeGreaterThan(laBrea+20);
  await expect(status).toBeEmpty();

  await trip.press('Home');
  await expect.poll(top).toBe(0);
  await glide(trip,jump);
  await page.mouse.wheel(0,-100);
  await page.waitForTimeout(60);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(trip).toBeFocused();
  await page.waitForTimeout(1200);
  expect(await clear(rows.last())).toBe(false);
  await expect(status).toBeEmpty();
});

test('a resize does not bring back a Line 33 choice the reader is scrolling away from',async({page})=>{
  const {trip,rows,jump} = await line33(page);
  const laBrea = rows.filter({hasText:'Venice / La Brea'});
  const past = () => laBrea.evaluate((row:HTMLTableRowElement)=>row.closest('[role=region]')!.scrollTop-row.offsetTop);
  await jump.selectOption({label:'Venice / La Brea'});
  await expect.poll(()=>clear(laBrea)).toBe(true);
  await page.waitForTimeout(600);
  // Resize the table in the same frame as the scroll, before the scrolling goes quiet.
  await trip.evaluate(el=>{
    el.addEventListener('scroll',()=>{ el.parentElement!.style.width = '300px'; },{once:true});
    el.scrollBy({top:400,behavior:'instant'});
  });
  await expect.poll(()=>trip.evaluate(el=>el.clientWidth)).toBeLessThanOrEqual(300);
  await page.waitForTimeout(600);
  expect(await past()).toBeGreaterThan(200);
});

for (const way of ['jumping','scrolling']) {
  test(`readers can move down the page right after ${way} to the first Line 33 stop`,async({page})=>{
    await page.setViewportSize({width:320,height:568});
    const {trip,jump} = await line33(page);
    await trip.evaluate(el=>el.parentElement!.scrollIntoView({block:'start',behavior:'instant'}));
    await trip.hover();
    // Move the page as soon as the table reaches its top.
    await trip.evaluate(el=>el.addEventListener('scroll',function move() {
      if (el.scrollTop > 0) return;
      el.removeEventListener('scroll',move);
      setTimeout(()=>window.scrollBy({top:260,behavior:'instant'}),50);
    }));
    if (way === 'jumping') await jump.selectOption({label:'Patsaouras Transit Plaza'});
    else await page.mouse.wheel(0,-20000);
    await expect.poll(()=>covered(trip)).toBeGreaterThan(200);
    await page.waitForTimeout(900);
    expect(await covered(trip)).toBeGreaterThan(200);
  });
}

test('the arrival example buttons stay readable while pressed',async({page})=>{
  const {back} = await line33(page);
  for (const button of [back,page.getByRole('button',{name:'25%'}),page.getByRole('button',{name:'50%'})]) {
    await button.hover();
    await page.mouse.down();
    await expect(button).toHaveCSS('color','rgb(255, 255, 255)');
    expect(await button.evaluate(el=>getComputedStyle(el).backgroundColor===getComputedStyle(document.querySelector('figcaption + p strong')!).color)).toBe(true);
    await page.mouse.up();
  }
});

test('Line 33 rows come out from under the pinned controls on a small phone',async({page})=>{
  await page.setViewportSize({width:320,height:568});
  const {comparison,trip,rows,highlighted,jump,back} = await line33(page);
  await cover(trip);
  for (const control of [jump,back,comparison.getByText('Recorded',{exact:true}).first()])
    await expect(control).toBeInViewport({ratio:1});
  expect(await clear(highlighted.first())).toBe(false);
  await back.focus();
  await page.keyboard.press('Tab');
  await expect(trip).toBeFocused();
  await expect.poll(()=>covered(trip)).toBeLessThanOrEqual(1);
  expect(await clear(highlighted.first())).toBe(true);

  await cover(trip);
  await page.keyboard.press('Home');
  await expect.poll(()=>clear(rows.first())).toBe(true);

  await back.click();
  await expect.poll(()=>clear(highlighted)).toBe(true);
  await cover(trip);
  await trip.hover({position:{x:100,y:300}});
  await page.mouse.wheel(0,-2000);
  await expect.poll(()=>clear(rows.first())).toBe(true);

  // Scrolling the page itself still slides the table under the controls.
  await cover(trip);
  await page.waitForTimeout(600);
  expect(await covered(trip)).toBeGreaterThan(100);
});

test('Line 33 headings stay over their columns beside a scrollbar that takes up space',async({playwright,baseURL})=>{
  const browser = await playwright.chromium.launch({channel:'chrome',ignoreDefaultArgs:['--hide-scrollbars']});
  const page = await browser.newPage({baseURL});
  const {comparison,trip} = await line33(page);
  await page.addStyleTag({content:'::-webkit-scrollbar { width:15px }'});
  await expect.poll(()=>trip.evaluate((el:HTMLElement)=>el.offsetWidth-el.clientWidth)).toBe(15);
  const middles = (cells:Locator) => cells.evaluateAll(list=>list.map(cell=>{
    const box = cell.getBoundingClientRect();
    return (box.left+box.right)/2;
  }));
  const headings = await middles(comparison.locator('.columns span'));
  const columns = await middles(comparison.locator('thead th'));
  expect(headings).toHaveLength(4);
  headings.forEach((middle,index)=>expect(Math.abs(middle-columns[index])).toBeLessThanOrEqual(1));
  await browser.close();
});

test('Line 33 marks the approach estimate and compares both on-time rates',async({page})=>{
  const {comparison} = await line33(page);
  await expect(comparison.getByRole('row',{name:/Figueroa/})).toContainText('8:07:04');
  await expect(comparison.getByRole('row',{name:/Vermont/})).toContainText('8:11:04');
  await expect(comparison.getByRole('row',{name:/Venice \/ Oak/})).toContainText('8:07:34*');
  await expect(comparison.getByText('* We used the last report as the bus approached the stop.')).toBeVisible();
  await expect(comparison.getByText('Timepoints only')).toHaveText(/1 of 1 on time\s*100%/);
  await expect(comparison.getByText('All measured stops')).toHaveText(/6 of 8 on time\s*75%/);
});

test('Line 33 jumps glide, or land at once when motion is reduced',async({page})=>{
  for (const reducedMotion of ['no-preference','reduce'] as const) {
    await page.emulateMedia({reducedMotion});
    const {trip,rows,jump} = await line33(page);
    const positions = await trip.evaluateHandle(el=>{
      const seen:number[] = [];
      el.addEventListener('scroll',()=>seen.push(el.scrollTop));
      return seen;
    });
    await jump.selectOption({label:'5th / Santa Monica'});
    await expect.poll(()=>clear(rows.last())).toBe(true);
    const steps = await positions.evaluate(seen=>new Set(seen).size);
    // An instant jump can land before its one scroll event fires.
    if (reducedMotion === 'reduce') expect(steps).toBeLessThanOrEqual(1);
    else expect(steps).toBeGreaterThan(2);
  }
});
