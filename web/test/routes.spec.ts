import { test, expect } from '@playwright/test';

for (const width of [390, 1440]) {
  test('Explore Metro at ' + width, async ({page}, info) => {
    const errors: string[] = [];
    await page.route('**/positions.json', r => r.fulfill({json:[]}));
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => { if(msg.type()==='error') console.log(msg.text()); });
    page.on('requestfailed', r => console.log(r.url(),r.failure()));
    page.on('response', r => { if(r.status() >= 400) console.log(r.url(),r.status()); });
    await page.setViewportSize({width,height:900});
    await page.goto('/');
    const badges = page.locator('.shortcuts .group:nth-child(2) button');
    await expect(badges).toHaveCount(114);
    expect((await badges.allTextContents()).slice(0,11)).toEqual(['A','B','C','D','E','K','G','J','720','754','761']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await page.evaluate(() => performance.getEntriesByType('resource').some(r=>r.name.endsWith('/network.json')))).toBe(false);
    await page.screenshot({path:info.outputPath('hero.png')});
    const search = page.getByLabel('Find a line');
    await search.fill('99999');
    await search.press('Enter');
    await expect(page.getByText(/No matching/)).toBeVisible();
    await page.getByRole('button',{name:'A Line', exact:true}).click();
    await expect(search).toHaveValue('A Line');
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.locator('dialog .map-status')).toHaveCount(0,{timeout:15000});
    const filterBtn = page.getByRole('button',{name:'Route filters'});
    await expect(filterBtn).toContainText('A Line');
    await filterBtn.click();
    await page.getByLabel('Filter route list').fill('720');
    await page.getByRole('button',{name:'Only Line 720'}).click();
    await expect(filterBtn).toContainText('Line 720');
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Zoom in'}).click();
    await page.screenshot({path:info.outputPath('map.png')});
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.full')).toHaveCount(0);
    await page.getByText('Open full map',{exact:false}).click();
    await expect(filterBtn).toContainText('All routes');
    await expect(page).toHaveURL(/#map$/);
    await filterBtn.click();
    const aCheckbox = page.locator('#map-filters input[type=checkbox]').first();
    await expect(aCheckbox).toBeChecked();
    await aCheckbox.uncheck();
    await expect(filterBtn).toContainText('113 of 114 routes');
    await expect(page).toHaveURL(/#map=!A$/);
    await page.reload();
    await expect(page.locator('dialog.full')).toBeVisible();
    await expect(filterBtn).toContainText('113 of 114 routes');
    await page.getByRole('button',{name:'Show all routes'}).click();
    await expect(filterBtn).toContainText('All routes');
    await filterBtn.click();
    await page.getByRole('button',{name:'Clear all'}).click();
    await expect(filterBtn).toContainText('No routes');
    await expect(page).toHaveURL(/#map=none$/);
    await page.getByRole('button',{name:'Show all routes'}).click();
    await expect(filterBtn).toContainText('All routes');
    await page.keyboard.press('Escape');
    const toggle3d = page.getByRole('button',{name:'Toggle 3D view'});
    await expect(toggle3d).toHaveAttribute('aria-pressed','false');
    await toggle3d.click();
    await expect(toggle3d).toHaveAttribute('aria-pressed','true');
    await expect(toggle3d).toHaveText('2D');
    await toggle3d.click();
    await expect(toggle3d).toHaveAttribute('aria-pressed','false');
    await page.getByRole('button',{name:'Close map'}).click();
    await expect(page.locator('dialog.full')).toHaveCount(0);
    await expect(page).not.toHaveURL(/#map/);
    expect(errors).toEqual([]);
  });
}

test('Search by street with the keyboard', async ({page}) => {
  await page.goto('/');
  const input = page.getByRole('combobox');
  await input.fill('Wilshire');
  await expect(page.getByRole('option')).toHaveCount(4);
  await input.press('Escape');
  await expect(page.getByRole('listbox')).toBeHidden();
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await expect(page.getByRole('option',{selected:true})).toContainText('Line 20');
  await input.press('Enter');
  await expect(page.getByRole('button',{name:'Route filters'})).toContainText('Line 20');
  await page.keyboard.press('Escape');
  await expect(input).toBeFocused();
});

test('Shortcuts stay in place while typing and bus suggestions open the map', async ({page}) => {
  await page.goto('/');
  const shortcuts = page.locator('.shortcuts .group:nth-child(2) button');
  const positions = () => shortcuts.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().left));
  await page.getByRole('combobox').fill('Wilshire');
  const initial = await positions();
  const rapid = page.getByRole('option', {name:/Line 720/});
  const local = page.getByRole('option', {name:/Line 20 /});
  await expect(local.locator('b')).toHaveCSS('background-color','rgb(232, 119, 34)');
  await expect(rapid.locator('b')).toHaveCSS('background-color','rgb(191, 13, 62)');
  expect(await positions()).toEqual(initial);
  await rapid.click();
  await expect(page).toHaveURL(/#map=720$/);
});

test('Tap a combined line at narrow phone width', async ({browser}) => {
  const page = await browser.newPage({hasTouch:true,viewport:{width:320,height:720}});
  await page.goto('/');
  await page.getByRole('combobox').fill('48');
  await page.getByRole('option').first().tap();
  await expect(page.getByRole('button',{name:'Route filters'})).toContainText('Line 10/48');
  await page.close();
});

test('Hero preview loops without live requests and full map loads live positions', async ({page}) => {
  const now = Math.floor(Date.now()/1000);
  const feeds: string[] = [];
  await page.route('**/positions.json*', r => {
    feeds.push(r.request().url());
    return r.fulfill({json:[
      [1,'801',now,-118.258822,34.04861,0], [2,'20',now-120,-118.25,34.05,1]
    ]});
  });
  await page.goto('/');
  await expect(page.locator('[data-city-bus]')).toHaveCount(2);
  await expect(page.locator('.gps')).toHaveText('Downtown LA · Preview',{useInnerText:true});
  await expect(page.locator('.gps')).not.toContainText(/Live|delay/);
  expect(feeds).toEqual([]);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect.poll(() => page.locator('[data-city-bus]').first().evaluate(el => el.getAnimations().filter(a=>a.playState==='running').length)).toBe(0);

  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');
  await page.getByText('Open full map').click();
  await expect(page.locator('dialog .map-status')).toHaveCount(0,{timeout:15000});
  await expect.poll(() => feeds.some(u => u.includes('/positions.json'))).toBe(true);
  await expect(page.locator('.gps')).not.toContainText(/delay/);
  await page.getByRole('button',{name:'Close map'}).click();
  await expect(page.locator('[data-city-bus]')).toHaveCount(2);
});

test('Carousel advances, pauses and wraps through both ends while dragging', async ({page}) => {
  await page.goto('/');
  const strip = page.locator('.shortcuts');
  const left = () => strip.evaluate(el => el.scrollLeft);
  const cycle = await strip.locator('.group').first().evaluate(el => Math.round(el.getBoundingClientRect().width));
  const initial = await left();
  await expect.poll(left).toBeGreaterThan(initial + 3);
  await page.getByLabel(/Pause transit animation/).click();
  const paused = await left();
  await page.waitForTimeout(250);
  expect(await left()).toBe(paused);
  const box = (await strip.boundingBox())!;
  for (const direction of [1,-1]) {
    const start = Math.round(cycle * (1 - direction * .5)) + direction * 40;
    await strip.evaluate((el,x) => el.scrollLeft=x,start);
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x+120,y);
    await page.mouse.down();
    await page.mouse.move(box.x+120+direction*90,y,{steps:8});
    await page.mouse.up();
    expect(await left()).toBeCloseTo(start+direction*(cycle-90),0);
    await expect(page.locator('dialog.full')).toHaveCount(0);
  }
});

test('Reduced motion keeps the carousel still and arrow keys browse a single tab stop', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/');
  const strip = page.locator('.shortcuts');
  const left = () => strip.evaluate(el => el.scrollLeft);
  await expect.poll(left).toBeGreaterThan(0);
  const initial = await left();
  const inset = await strip.evaluate(el => el.children[1].children[0].getBoundingClientRect().left - el.getBoundingClientRect().left);
  expect(inset).toBeGreaterThanOrEqual(14);
  expect(inset).toBeLessThan(18);
  await page.waitForTimeout(350);
  expect(await left()).toBe(initial);
  await page.getByRole('combobox').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button',{name:'Line 690',exact:true})).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button',{name:'A Line',exact:true})).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('.to-map')).toBeFocused();
});
