import { test, expect } from '@playwright/test';

test.describe('bottom bar and layers panel', () => {
  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');

  test('layers panel browses lines, toggles switches, solos layers, and syncs closed-panel summary and clear', async ({ page }) => {
    const now = Math.floor(Date.now() / 1000);
    await page.route('**/positions.json*', route =>
      route.fulfill({
        json: [
          [1, '805', now, -118.251259, 34.049316, 1], // D (Rail)
          [2, '20', now, -118.2482, 34.04289, 1],     // 20 (Local)
          [3, '720', now, -118.2627, 34.05433, 1],    // 720 (Rapid)
          [4, '910', now, -118.25, 34.05, 0],         // J (Busways)
        ],
      }),
    );

    await page.goto('/#map');
    await expect(page.locator('.live-status i.live')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.active-filter-summary')).toHaveCount(0);

    const layersBtn = page.getByRole('button', { name: /^Layers/ });
    await layersBtn.click();
    const panel = page.locator('#map-layers');
    await expect(panel).toBeVisible();

    // Live counts appear for each layer.
    await expect(panel).toContainText('1 train now');
    await expect(panel).toContainText('1 bus now');

    // Turning Local off updates the bar summary and hides Local vehicles.
    const localSwitch = panel.getByRole('switch', { name: 'Local' });
    await localSwitch.click();
    await expect(localSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('.active-filter-summary')).toContainText('11 of 114 lines');

    await panel.getByRole('button', { name: 'Clear all' }).click();
    await expect(page.locator('.active-filter-summary')).toHaveText('No lines');
    await expect(page).toHaveURL(/#map=none$/);

    // Show all restores everything.
    await panel.getByRole('button', { name: 'Show all', exact: true }).click();
    await expect(localSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.active-filter-summary')).toHaveCount(0);

    // Opening Rail shows its 6 lines without leaving Layers; unchecking one puts Rail in partial state.
    await panel.locator('.layer-open[data-layer="rail"]').click();
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Rail');
    await expect(panel.locator('.line-list li')).toHaveCount(6);
    await panel.locator('.line-list input[type=checkbox]').first().click();
    await expect(page.locator('.active-filter-summary')).toHaveText('113 of 114 lines');
    await expect(page).toHaveURL(/#map=!A$/);

    // Back to layers shows Rail partial state and 5 of 6 lines.
    await panel.getByRole('button', { name: 'Back to layers' }).click();
    const railSwitch = panel.getByRole('switch', { name: 'Rail' });
    await expect(railSwitch).toHaveAttribute('data-state', 'partial');
    await expect(panel).toContainText('5 of 6 lines');

    // Rail only and Buses only group buttons work in one tap.
    await panel.getByRole('button', { name: 'Rail only' }).click();
    await expect(page.locator('.active-filter-summary')).toHaveText('Rail only');
    await expect(railSwitch).toHaveAttribute('data-state', 'on');
    await expect(panel.getByRole('switch', { name: 'Local' })).toHaveAttribute('aria-checked', 'false');

    await panel.getByRole('button', { name: 'Buses only' }).click();
    await expect(page.locator('.active-filter-summary')).toHaveText('Buses only');
    await expect(railSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(panel.getByRole('switch', { name: 'Local' })).toHaveAttribute('aria-checked', 'true');

    // Opening Busways and clicking Only solos that layer.
    await panel.locator('.layer-open[data-layer="busways"]').click();
    await panel.getByRole('button', { name: 'Show only Busways' }).click();
    await expect(page.locator('.active-filter-summary')).toHaveText('Busways only');

    // Escape closes Layers and returns focus to the Layers button, keeping the closed-panel summary visible.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(layersBtn).toBeFocused();
    await expect(page.locator('.active-filter-summary')).toHaveText('Busways only');

    // One-tap clear button in the closed bar restores all routes.
    await page.getByRole('button', { name: 'Show all routes' }).click();
    await expect(page.locator('.active-filter-summary')).toHaveCount(0);
  });

  test('search across all lines shows results, solos a line, handles no matches, and supports keyboard navigation', async ({ page }) => {
    await page.route('**/positions.json*', route => route.fulfill({ json: [] }));
    await page.goto('/#map');
    const layersBtn = page.getByRole('button', { name: /^Layers/ });
    await expect(layersBtn).toBeVisible({ timeout: 10000 });
    await layersBtn.click();

    const panel = page.locator('#map-layers');
    const search = panel.getByLabel('Search lines or streets');

    // Search by street finds matching bus lines across groups.
    await search.fill('Wilshire');
    const boxes = panel.locator('.line-list input[type=checkbox]');
    await expect(boxes.first()).toBeVisible();
    const count = await boxes.count();
    expect(count).toBeGreaterThanOrEqual(2);

    // ArrowDown from search focuses the first checkbox; ArrowDown/ArrowUp/End/Home navigate the list.
    await search.press('ArrowDown');
    await expect(boxes.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(boxes.nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(boxes.last()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(boxes.first()).toBeFocused();

    // Space toggles the focused line checkbox.
    await page.keyboard.press('Space');
    await expect(boxes.first()).not.toBeChecked();
    await expect(page.locator('.active-filter-summary')).toHaveText('113 of 114 lines');

    // Only shows just that line, reflected in the bar after closing Layers.
    await search.fill('720');
    await panel.getByRole('button', { name: 'Only Line 720' }).click();
    await expect(page.locator('.active-filter-summary')).toHaveText('Line 720');
    await expect(page).toHaveURL(/#map=720$/);

    // Non-matching query shows empty state and Clear search restores the layer list.
    await search.fill('no-such-route-9999');
    await expect(panel.locator('.layers-empty')).toContainText('No lines match');
    await panel.locator('.layers-empty').getByRole('button', { name: 'Clear search' }).click();
    await expect(panel.locator('.layers-list .layer-row')).toHaveCount(4);

    // ArrowRight on a layer row opens its line list from the keyboard.
    const railOpen = panel.locator('.layer-open[data-layer="rail"]');
    await railOpen.focus();
    await page.keyboard.press('ArrowRight');
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Rail');

    // Escape closes Layers and keeps the one-line summary visible with its clear button.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(layersBtn).toBeFocused();
    await expect(page.locator('.active-filter-summary')).toHaveText('Line 720');
    await page.getByRole('button', { name: 'Show all routes' }).click();
    await expect(page.locator('.active-filter-summary')).toHaveCount(0);
    await expect(page).toHaveURL(/#map$/);
  });

  test('levels in Layers preserve share link values and Escape closes Layers before ride panel before map', async ({ page }) => {
    const now = Math.floor(Date.now() / 1000);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { value: undefined });
      Object.defineProperty(navigator, 'clipboard', { value: undefined });
    });
    await page.route('**/positions.json*', route =>
      route.fulfill({ json: [[22, '20', now, -118.2482, 34.04289, 1, 'trip1']] }),
    );
    await page.goto(`/#map=20;v=-118.2482,34.04289,15,0,0,0;t=20,trip1,${now},0`);
    await expect(page.locator('.ride-panel')).toBeVisible({ timeout: 10000 });

    const layersBtn = page.getByRole('button', { name: /^Layers/ });
    await layersBtn.click();
    await expect(page.locator('#map-layers')).toBeVisible();

    // First Escape closes Layers and returns focus to Layers button, keeping ride panel open.
    await page.keyboard.press('Escape');
    await expect(page.locator('#map-layers')).toHaveCount(0);
    await expect(layersBtn).toBeFocused();
    await expect(page.locator('.ride-panel')).toBeVisible();

    // Second Escape closes ride panel, keeping map open.
    await page.keyboard.press('Escape');
    await expect(page.locator('.ride-panel')).toHaveCount(0);
    await expect(page.locator('dialog.full')).toBeVisible();

    // Selecting Underground writes level 2 in shared link.
    await layersBtn.click();
    await page.getByRole('radio', { name: 'Underground' }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.active-filter-summary')).toContainText('Underground');
    await page.getByRole('button', { name: 'Share map' }).click();
    await expect(page.getByLabel('Copy map link')).toHaveValue(/,2$/);
  });

  test('bottom bar and mobile filter pill fit 320 px with 44 px targets, no horizontal scroll, and readable attribution', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.route('**/positions.json*', route => route.fulfill({ json: [] }));
    await page.goto('/#map=A');
    const bar = page.locator('.bottom-bar');
    await expect(bar).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.maplibregl-ctrl-attrib')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: 'Share map' })).toBeVisible({ timeout: 10000 });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);

    const barBox = (await bar.boundingBox())!;
    expect(barBox.x).toBeGreaterThanOrEqual(0);
    expect(barBox.x + barBox.width).toBeLessThanOrEqual(320);

    for (const btn of await bar.locator('button').all()) {
      const b = (await btn.boundingBox())!;
      expect(b.width).toBeGreaterThanOrEqual(44);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }

    // Closed-panel filter pill sits above the bar with 44 px targets and clears in one tap.
    const pill = page.locator('.mobile-filter-pill');
    await expect(pill).toBeVisible();
    await expect(pill).toContainText('A Line');
    const pillBox = (await pill.boundingBox())!;
    expect(pillBox.x).toBeGreaterThanOrEqual(0);
    expect(pillBox.x + pillBox.width).toBeLessThanOrEqual(320);
    expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(barBox.y + 1);
    for (const btn of await pill.locator('button').all()) {
      const b = (await btn.boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(44);
    }

    // Back button stays standalone at top left with a 44 px height.
    const backBox = (await page.getByRole('button', { name: 'Back' }).boundingBox())!;
    expect(backBox.height).toBeGreaterThanOrEqual(44);

    const attribBox = (await page.locator('.maplibregl-ctrl-attrib').boundingBox())!;
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(attribBox.y + 2);

    // Tapping clear removes the pill and restores all routes.
    await page.getByRole('button', { name: 'Show all routes' }).click();
    await expect(pill).toHaveCount(0);
  });

  test('a ride on a phone takes the place of the bottom bar and keeps the 3D button', async ({ page }) => {
    const now = Math.floor(Date.now() / 1000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/positions.json*', route =>
      route.fulfill({ json: [[22, '20', now, -118.2482, 34.04289, 1, 'trip1']] }),
    );
    await page.goto(`/#map=20;v=-118.2482,34.04289,15,0,0,0;t=20,trip1,${now},0`);
    const panel = page.locator('.ride-panel');
    await expect(panel).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.bottom-bar')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: '3D' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.bottom-bar')).toBeVisible();
  });
});
