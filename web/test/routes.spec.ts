import { test, expect, type Locator } from '@playwright/test';

async function expectMetroLettering(badges:Locator) {
  await expect(badges.first()).toBeVisible();
  expect(await badges.evaluateAll(tags => tags.filter(tag => {
    const black = ['E','J','K'].includes(tag.textContent.trim());
    return getComputedStyle(tag).color !== (black ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)');
  }).map(tag => tag.textContent))).toEqual([]);
}

for (const width of [390, 1440]) {
  test('Explore Metro at ' + width, async ({page}) => {
    const errors: string[] = [];
    await page.route('**/positions.json*', r => r.fulfill({json:[]}));
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => { if(['warning','error'].includes(msg.type())) errors.push(msg.text()); });
    await page.setViewportSize({width,height:900});
    await page.goto('/');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await page.evaluate(() => performance.getEntriesByType('resource').some(r=>r.name.endsWith('/network.json')))).toBe(false);
    const search = page.getByLabel('Find a line');
    await search.fill('99999');
    await search.press('Enter');
    await expect(page.getByText(/No matching/)).toBeVisible();
    await search.fill('A'); await page.getByRole('option').first().click();
    await expect(search).toHaveValue('A Line');
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.locator('dialog .map-status')).toHaveCount(0,{timeout:15000});
    const filterBtn = page.getByRole('button',{name:'Route filters'});
    await expect(filterBtn).toContainText('A Line');
    await filterBtn.click();
    await expectMetroLettering(page.locator('.route-tag'));
    await page.getByLabel('Filter route list').fill('720');
    await page.getByRole('button',{name:'Only Line 720'}).click();
    await expect(filterBtn).toContainText('Line 720');
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Zoom in'}).click();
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

test('Bus suggestions open the map, including "Bus 720" queries', async ({page}) => {
  await page.goto('/');
  const combobox = page.getByRole('combobox');
  await combobox.fill('Bus 720');
  await expect(page.getByRole('option', {name:/Line 720/})).toBeVisible();
  await combobox.fill('Wilshire');
  const rapid = page.getByRole('option', {name:/Line 720/});
  const local = page.getByRole('option', {name:/Line 20 /});
  await expect(local.locator('b')).toHaveCSS('background-color','rgb(232, 119, 34)');
  await expect(local.locator('b')).toHaveCSS('color','rgb(255, 255, 255)');
  await expect(rapid.locator('b')).toHaveCSS('background-color','rgb(191, 13, 62)');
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
  await expect(page.getByRole('button',{name:'Route filters'})).toContainText('Line 10/48');
  await page.close();
});

test('Header disabled links, footer links, and preview navigation', async ({page}) => {
  let liveRequests = 0;
  await page.route('**/positions.json*', r => { liveRequests++; return r.fulfill({json:[]}); });
  await page.goto('/');
  await expect(page.locator('.gps')).toHaveText('Downtown LA · Preview',{useInnerText:true});
  expect(liveRequests).toBe(0);
  await expect(page.locator('header nav a[aria-disabled="true"]').first()).toHaveCSS('cursor','default');
  const links = page.locator('footer a[href]');
  await expect(links).toHaveCount(7);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener');
  }
  await page.getByRole('combobox').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('.browse')).toBeFocused();
});

test('Browse all routes by service and open a line', async ({page}) => {
  await page.goto('/');
  const browse = page.getByRole('button', {name:'Browse all routes'});
  await browse.click();
  const directory = page.getByRole('dialog', {name:'Browse all routes'});
  await expect(directory.locator('h3')).toHaveText(['Rail','Busway','Bus']);
  await expect(directory.locator('.lines button')).toHaveCount(114);
  const badges = directory.locator('.line-badge');
  await expect(badges).toHaveCount(114);
  await expectMetroLettering(badges);
  for (const [line, background] of [
    ['2','rgb(232, 119, 34)'], ['G','rgb(252, 76, 2)'], ['J','rgb(173, 184, 191)'],
    ['B','rgb(227, 19, 27)'], ['K','rgb(233, 107, 176)'],
  ]) {
    await expect(badges.filter({hasText:new RegExp('^'+line+'$')})).toHaveCSS('background-color',background);
  }
  await page.keyboard.press('Escape');
  await expect(browse).toBeFocused();
  await browse.click();
  await directory.getByRole('button',{name:'Line 720'}).click();
  await expect(directory).toBeHidden();
  await expect(page).toHaveURL(/#map=720$/);
});

test('route directory filters by destination, street and either number of a combined line',async ({page})=>{
  await page.setViewportSize({width:360,height:740});
  await page.goto('/');
  const open = page.getByRole('button',{name:'Browse all routes'});
  await open.click();
  const dialog = page.getByRole('dialog',{name:'Browse all routes'});
  const field = dialog.getByRole('textbox',{name:'Search routes'});
  await field.fill('Santa Monica');
  await expect(dialog.getByRole('button',{name:'E Line',exact:true})).toBeVisible();
  await field.fill('Wilshire');
  await expect(dialog.getByRole('button',{name:'Line 720',exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Busway',exact:true}).click();
  await expect(dialog.getByRole('status')).toContainText('0 of');
  await dialog.getByRole('button',{name:'Reset filters'}).click();
  await expect(field).toBeFocused();
  await field.fill('236');
  await field.press('ArrowDown');
  await expect(dialog.getByRole('button',{name:'Line 235/236'})).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await open.click();
  await expect(field).toHaveValue('');
  await field.fill('720');
  await field.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#map=720$/);
});
