import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('the page describes itself to search engines and link previews',async({request})=>{
  // Read as a crawler reads it: the HTML as served, with no script run.
  const html = await (await request.get('/')).text();
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  expect(description).toMatch(/^An independent record of how LA Metro/);
  expect(html).toContain(`<meta property="og:description" content="${description}"`);
  for (const [property,content] of [['og:title','HowLate.LA'],['og:type','website'],['og:site_name','HowLate.LA']])
    expect(html).toContain(`<meta property="${property}" content="${content}"`);
});

test('the About page is served as HTML and describes itself',async({request})=>{
  const html = await (await request.get('/about')).text();
  expect(html).toContain('<title>About | HowLate.LA</title>');
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  expect(description).toMatch(/^An independent record of how LA Metro/);
  expect(html).toContain(`<meta property="og:description" content="${description}"`);
  expect(html).toContain('Why I built it');
});

test('links that leave the site open in a new tab, and links within it do not',async({page})=>{
  for (const path of ['/','/about']) {
    await page.goto(path);
    const outside = page.locator('a[href^="https://"],a[href="/credits.txt"]');
    expect(await outside.count()).toBeGreaterThan(6);
    for (const link of await outside.all()) await expect(link).toHaveAttribute('target','_blank');
    await expect(page.locator('a[href="/"][target],a[href="/about"][target]')).toHaveCount(0);
  }
});

test('About opens from the homepage and its logo leads back, on desktop and mobile',async({page})=>{
  for (const width of [1280,390]) {
    await page.setViewportSize({width,height:800});
    await page.goto('/');
    if (width === 390) await page.getByRole('button',{name:'Menu'}).click();
    await page.getByRole('navigation').getByRole('link',{name:'About'}).click();
    await expect(page).toHaveURL('/about');
    await expect(page.getByRole('heading',{level:1,name:'About HowLate.LA'})).toBeVisible();
    await expect(page.locator('#site-nav [aria-current=page]')).toHaveText('About');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole('banner').getByRole('link',{name:'HowLate.LA'}).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading',{level:1,name:/How late is/})).toBeVisible();
  }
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
    '/*\n  X-Frame-Options: DENY\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Permissions-Policy: geolocation=(self), camera=(), microphone=()',
    '/_app/immutable/*\n  Cache-Control: public, max-age=31536000, immutable',
    'https://:project.pages.dev/*\n  X-Robots-Tag: noindex',
    'https://:version.:project.pages.dev/*\n  X-Robots-Tag: noindex',
  ]) expect(built('_headers')).toContain(rule);
  expect(built('404.html')).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
});

test('the 404 page has the homepage\'s header on desktop and mobile, and only its logo links home',async({page})=>{
  for (const width of [1280,390]) {
    await page.setViewportSize({width,height:800});
    await page.goto('/');
    const home = await page.getByRole('banner').boundingBox();
    await page.goto('/404.html');
    const link = page.locator('header a');
    await expect(link).toHaveAttribute('href','/');
    const logo = await page.locator('header img').boundingBox();
    expect(logo!.width).toBeGreaterThan(0);
    expect((await link.boundingBox())!.width).toBeCloseTo(logo!.width,1);
    expect((await page.getByRole('banner').boundingBox())!.height).toBeCloseTo(home!.height,0);
  }
});

test('the 404 page centers its message in the space under the header',async({page})=>{
  // The narrow one wraps the headline, so its lines have to be centered too.
  for (const view of [{width:1280,height:720},{width:320,height:640}]) {
    await page.setViewportSize(view);
    await page.goto('/404.html');
    // Across, by where the text sits: a box can span the page with its text at one side.
    for (const selector of ['h1','main p','main a']) {
      const middle = await page.locator(selector).evaluate(element=>{
        const range = document.createRange();
        range.selectNodeContents(element);
        const {left,right} = range.getBoundingClientRect();
        return (left+right)/2;
      });
      expect(middle,`${selector} at ${view.width}`).toBeCloseTo(view.width/2,0);
    }
    const box = async(selector:string)=>(await page.locator(selector).boundingBox())!;
    const [header,heading,link] = [await box('header'),await box('h1'),await box('main a')];
    expect((heading.y+link.y+link.height)/2,`down at ${view.width}`).toBeCloseTo((header.y+header.height+view.height)/2,0);
  }
});

test('the About train stops at each station and respects reduced motion',async({page})=>{
  for (const [width,height] of [[1440,900],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.goto('/about');
    const list = page.locator('article ol');
    const {top,bottom} = await list.evaluate(el=>{
      const box = el.getBoundingClientRect();
      return {top:box.top+scrollY,bottom:box.bottom+scrollY};
    });
    const atStation = async(progress:number,index:number)=>{
      await page.evaluate(y=>scrollTo(0,y),bottom-height+progress*(height-bottom+top));
      await expect.poll(()=>list.evaluate((el,i)=>{
        const trains = [...el.querySelectorAll('.train')].filter(train=>getComputedStyle(train.parentElement!).opacity === '1');
        if (trains.length !== 1) return Infinity;
        const train = trains[0].getBoundingClientRect();
        const stop = el.children[i].querySelector('circle')!.getBoundingClientRect();
        return Math.hypot(train.x+train.width/2-stop.x-stop.width/2,train.y+train.height/2-stop.y-stop.height/2);
      },index)).toBeLessThan(1);
    };
    await atStation(0,0);
    await atStation(.525,1);
    await atStation(.85,2);
    await atStation(0,0);
    await page.emulateMedia({reducedMotion:'reduce'});
    await atStation(.525,0);
    await atStation(.85,0);
  }
});
