import { test, expect } from '@playwright/test';

for (const width of [390, 1440]) {
  test('Explore Metro at ' + width, async ({page}, info) => {
    const errors: string[] = [];
    await page.route('**/downtown.json', r => r.fulfill({json:[]}));
    await page.route('**/positions.json', r => r.fulfill({json:[]}));
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => { if(msg.type()==='error') console.log(msg.text()); });
    page.on('requestfailed', r => console.log(r.url(),r.failure()));
    page.on('response', r => { if(r.status() >= 400) console.log(r.url(),r.status()); });
    await page.setViewportSize({width,height:900});
    await page.goto('/');
    await expect(page.locator('.group').first().locator('button')).toHaveCount(6);
    await page.getByRole('tab',{name:'Bus'}).click();
    await expect(page.locator('.group').first().locator('button')).toHaveCount(108);
    await page.getByRole('tab',{name:'Rail'}).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await page.evaluate(() => performance.getEntriesByType('resource').some(r=>r.name.endsWith('.geojson')))).toBe(false);
    await page.screenshot({path:info.outputPath('hero.png')});
    const search = page.getByLabel('Search routes');
    await search.fill('99999');
    await search.press('Enter');
    await expect(page.getByText(/No matching/)).toBeVisible();
    await page.getByLabel('Pause carousel').click();
    await page.getByRole('button',{name:'A Line', exact:true}).click();
    await expect(search).toHaveValue('A Line');
    await search.press('Enter');
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.locator('dialog [role=status]')).toBeEmpty({timeout:15000});
    const route = page.getByLabel('Map route');
    await expect(route).toHaveValue('A');
    await route.selectOption('720');
    await page.getByRole('button',{name:'Zoom in'}).click();
    await page.screenshot({path:info.outputPath('map.png')});
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.full')).toHaveCount(0);
    await page.getByText('Open full map',{exact:false}).click();
    await expect(route).toHaveValue('');
    await page.getByText('Close map').click();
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
  await expect(page.getByLabel('Map route')).toHaveValue('20');
  await page.keyboard.press('Escape');
  await expect(input).toBeFocused();
});

test('Carousel loops infinitely in both directions and supports click-and-drag', async ({page}) => {
  await page.route('**/downtown.json', r => r.fulfill({json:[]}));
  await page.route('**/positions.json', r => r.fulfill({json:[]}));
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/');

  const scroll = page.locator('.scroll');
  const readMetrics = () => scroll.evaluate(el => {
    const group = el.querySelector<HTMLElement>('.group')!;
    const buttons = Array.from(el.querySelectorAll<HTMLElement>('.group:nth-child(2) button'));
    const rect = el.getBoundingClientRect();
    const first = buttons[0].getBoundingClientRect();
    return {
      left: el.scrollLeft,
      groupWidth: group.offsetWidth,
      scrollWidth: el.scrollWidth,
      firstInset: first.left - rect.left,
    };
  });

  const initial = await readMetrics();
  expect(initial.scrollWidth).toBeGreaterThan(initial.groupWidth * 2);
  expect(initial.firstInset).toBeGreaterThanOrEqual(8);

  // Auto-advances on its own and pauses without resetting position.
  await page.waitForTimeout(350);
  const moved = await readMetrics();
  expect(moved.left).toBeGreaterThan(initial.left);
  await page.getByLabel('Pause carousel').click();
  const atPause = (await readMetrics()).left;
  await page.waitForTimeout(200);
  expect((await readMetrics()).left).toBeCloseTo(atPause, 0);

  // Dragging right from the start reveals the end of the cycle without selecting a button.
  const box = (await scroll.boundingBox())!;
  const midY = box.y + box.height / 2;
  await page.mouse.move(box.x + 80, midY);
  await page.mouse.down();
  await page.mouse.move(box.x + 320, midY, {steps:8});
  await page.mouse.up();
  await expect(page.getByLabel('Search routes')).toHaveValue('');
  const afterBack = await readMetrics();
  expect(afterBack.left).toBeGreaterThanOrEqual(afterBack.groupWidth * 0.5 - 1);
  expect(afterBack.left).toBeLessThan(afterBack.groupWidth * 1.5 + 1);

  // Dragging left across multiple loops keeps wrapping seamlessly on the Bus tab too.
  await page.getByRole('tab',{name:'Bus'}).click();
  await page.getByLabel('Pause carousel').click();
  for (let i = 0; i < 4; i++) {
    await page.mouse.move(box.x + box.width - 40, midY);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, midY, {steps:6});
    await page.mouse.up();
  }
  const busAfter = await readMetrics();
  expect(busAfter.left).toBeGreaterThanOrEqual(busAfter.groupWidth * 0.5 - 1);
  expect(busAfter.left).toBeLessThan(busAfter.groupWidth * 1.5 + 1);
  await expect(page.getByLabel('Search routes')).toHaveValue('');

  // A normal click still selects the route.
  await page.getByRole('tab',{name:'Rail'}).click();
  await page.getByLabel('Pause carousel').click();
  await page.getByRole('button',{name:'A Line', exact:true}).click();
  await expect(page.getByLabel('Search routes')).toHaveValue('A Line');

  // Reduced motion stops auto-advance and hides the pause toggle.
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.reload();
  await expect(page.getByLabel('Pause carousel')).toBeHidden();
  const rmStart = (await readMetrics()).left;
  await page.waitForTimeout(300);
  expect((await readMetrics()).left).toBe(rmStart);
});

test('Tap a combined line at narrow phone width', async ({browser}) => {
  const page = await browser.newPage({hasTouch:true,viewport:{width:320,height:720}});
  await page.goto('/');
  await page.getByRole('combobox').fill('48');
  await page.getByRole('option').first().tap();
  await expect(page.getByLabel('Map route')).toHaveValue('10/48');
  await page.close();
});

test('Skip expired positions and avoid the full feed in the hero', async ({page}) => {
  const now = Math.floor(Date.now()/1000);
  await page.route('**/downtown.json', r => r.fulfill({json:[
    [1,'801',now,-118.258822,34.04861], [2,'20',now-120,-118.25,34.05]
  ]}));
  await page.goto('/');
  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');
  await expect(page.locator('.city g')).toHaveCount(1);
  await expect(page.locator('.city title')).toHaveText('Train A');
  expect(await page.evaluate(() => performance.getEntriesByType('resource').some(r=>r.name.endsWith('/positions.json')))).toBe(false);
});

test('Downtown trains stay on their own track at shared stations', async ({page}) => {
  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');
  const now = Math.floor(Date.now()/1000);
  await page.route('**/downtown.json', r => r.fulfill({json:[
    [1,'801',now,-118.258822,34.04861,0], [2,'804',now,-118.258822,34.04861,0],
    [3,'802',now,-118.251259,34.049316,1], [4,'805',now,-118.251259,34.049316,1],
    [5,'801',now,-118.251259,34.049316], [6,'805',now,-118.26377,34.05158,1]
  ]}));
  await page.goto('/');
  await expect(page.locator('.city g')).toHaveCount(4);
  for (const width of [390,1440]) {
    await page.setViewportSize({width,height:900});
    // Wait for the responsive SVG and its ResizeObserver to settle.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const points = await page.locator('.city g').evaluateAll(nodes => nodes.map(node=>{
      const g = node as SVGGElement;
      const matrix = g.ownerSVGElement!.getCTM()!.inverse().multiply(g.getCTM()!);
      return {x:matrix.e,y:matrix.f,scale:g.ownerSVGElement!.getCTM()!.a};
    }));
    for (const [index,x,y] of [[0,240,337],[2,421,317]]) {
      const a = points[index], b = points[index+1];
      expect(Math.hypot(a.x-x,a.y-y)).toBeLessThan(14);
      expect(Math.hypot(b.x-x,b.y-y)).toBeLessThan(14);
      expect(a.x).toBeGreaterThan(b.x);
      expect(Math.hypot(a.x-b.x,a.y-b.y)*a.scale).toBeCloseTo(9,0);
    }
  }
});
