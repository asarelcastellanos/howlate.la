import { test, expect } from '@playwright/test';

for (const width of [390, 1440]) {
  test('Explore Metro at ' + width, async ({page}) => {
    const errors: string[] = [];
    await page.route('**/positions.json*', r => r.fulfill({json:[]}));
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => { if(['warning','error'].includes(msg.type())) errors.push(msg.text()); });
    await page.setViewportSize({width,height:900});
    await page.goto('/');
    const badges = page.locator('.shortcuts .group:nth-child(2) button');
    await expect(badges).toHaveCount(114);
    expect((await badges.allTextContents()).slice(0,11)).toEqual(['A','B','C','D','E','K','G','J','720','754','761']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await page.evaluate(() => performance.getEntriesByType('resource').some(r=>r.name.endsWith('/network.json')))).toBe(false);
    const search = page.getByLabel('Find a line');
    await search.fill('99999');
    await search.press('Enter');
    await expect(page.getByText(/No matching/)).toBeVisible();
    await page.getByRole('button',{name:'A Line', exact:true}).click();
    await expect(search).toHaveValue('A Line');
    await expect(page.getByRole('region',{name:'Map',exact:true})).toBeVisible();
    await expect(page.locator('dialog .map-status')).toHaveCount(0,{timeout:15000});
    const layersBtn = page.getByRole('button',{name:/^Layers/});
    await expect(page.locator('.active-filter-summary')).toHaveText('A Line');
    await layersBtn.click();
    await page.getByLabel('Search lines or streets').fill('720');
    await page.getByRole('button',{name:'Only Line 720'}).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.active-filter-summary')).toHaveText('Line 720');
    await page.getByRole('button',{name:'Zoom in'}).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.full')).toHaveCount(0);
    await page.getByText('Open full map',{exact:false}).click();
    await expect(page.locator('.active-filter-summary')).toHaveCount(0);
    await expect(page).toHaveURL(/#map$/);
    await layersBtn.click();
    await page.locator('.layer-open[data-layer="rail"]').click();
    const aCheckbox = page.locator('#map-layers .line-list input[type=checkbox]').first();
    await expect(aCheckbox).toBeChecked();
    await aCheckbox.uncheck();
    await page.keyboard.press('Escape');
    await expect(page.locator('.active-filter-summary')).toHaveText('113 of 114 lines');
    await expect(page).toHaveURL(/#map=!A$/);
    await page.reload();
    await expect(page.locator('dialog.full')).toBeVisible();
    await expect(page.locator('.active-filter-summary')).toHaveText('113 of 114 lines');
    await page.getByRole('button',{name:'Show all routes'}).click();
    await expect(page.locator('.active-filter-summary')).toHaveCount(0);
    await layersBtn.click();
    await page.getByRole('button',{name:'Clear all'}).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.active-filter-summary')).toHaveText('No lines');
    await expect(page).toHaveURL(/#map=none$/);
    await page.getByRole('button',{name:'Show all routes'}).click();
    await expect(page.locator('.active-filter-summary')).toHaveCount(0);
    const toggle3d = page.getByRole('button',{name:'Toggle 3D view'});
    await expect(toggle3d).toHaveAttribute('aria-pressed','false');
    await toggle3d.click();
    await expect(toggle3d).toHaveAttribute('aria-pressed','true');
    await expect(toggle3d).toHaveText('2D');
    await toggle3d.click();
    await expect(toggle3d).toHaveAttribute('aria-pressed','false');
    await page.getByRole('button',{name:'Back'}).click();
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
  await expect(page.locator('.active-filter-summary')).toHaveText('Line 20');
  await page.keyboard.press('Escape');
  await expect(input).toBeFocused();
});

test('Shortcuts stay in place while typing and bus suggestions open the map, including "Bus 720" queries', async ({page}) => {
  await page.goto('/');
  const shortcuts = page.locator('.shortcuts .group:nth-child(2) button');
  const positions = () => shortcuts.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().left));
  const combobox = page.getByRole('combobox');
  await combobox.fill('Bus 720');
  await expect(page.getByRole('option', {name:/Line 720/})).toBeVisible();
  await combobox.fill('Wilshire');
  const initial = await positions();
  const rapid = page.getByRole('option', {name:/Line 720/});
  const local = page.getByRole('option', {name:/Line 20 /});
  await expect(local.locator('b')).toHaveCSS('background-color','rgb(191, 86, 0)');
  await expect(local.locator('b')).toHaveCSS('color','rgb(255, 255, 255)');
  await expect(rapid.locator('b')).toHaveCSS('background-color','rgb(191, 13, 62)');
  expect(await positions()).toEqual(initial);
  await rapid.click();
  await expect(page).toHaveURL(/#map=720$/);
});

test('Tap a combined line at narrow phone width and toggle mobile menu', async ({browser}) => {
  const page = await browser.newPage({hasTouch:true,viewport:{width:320,height:720}});
  await page.goto('/');
  const menu = page.getByRole('button',{name:'Menu'});
  await expect(menu).toHaveAttribute('aria-expanded','false');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded','true');
  await expect(page.locator('#site-nav')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded','false');
  await page.getByRole('combobox').fill('48');
  await page.getByRole('option').first().tap();
  await expect(page.locator('.active-filter-summary')).toHaveText('Line 10/48');
  await page.close();
});

test('Header links are disabled and the preview makes no live requests', async ({page}) => {
  let liveRequests = 0;
  await page.route('**/positions.json*', r => { liveRequests++; return r.fulfill({json:[]}); });
  await page.goto('/');
  await expect(page.locator('.gps')).toHaveText('Downtown LA · Preview',{useInnerText:true});
  expect(liveRequests).toBe(0);
  await expect(page.locator('header nav a[aria-disabled="true"]').first()).toHaveCSS('cursor','default');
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
