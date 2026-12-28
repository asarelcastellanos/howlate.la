import { test, expect } from '@playwright/test';

test.describe('bottom bar and layers panel', () => {
  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');

  test('layers and route filter stay in step, show counts, partial state, show only, and show all', async ({ page }) => {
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

    const layersBtn = page.getByRole('button', { name: 'Layers' });
    await layersBtn.click();
    const panel = page.locator('#map-layers');
    await expect(panel).toBeVisible();

    // Live counts appear for each layer.
    await expect(panel).toContainText('1 train now');
    await expect(panel).toContainText('1 bus now');

    // Turning Local off updates the route filter summary and hides Local vehicles.
    const localSwitch = panel.getByRole('switch', { name: 'Local' });
    await localSwitch.click();
    await expect(localSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('.filter-label')).toContainText('of 114 routes');

    // Show all restores everything.
    await panel.getByRole('button', { name: 'Show all', exact: true }).click();
    await expect(localSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.filter-label')).toHaveText('All routes');

    // Unchecking one rail line in Route filters puts Rail in partial state.
    await page.getByRole('button', { name: 'Route filters' }).click();
    await page.locator('#map-filters input[type=checkbox]').first().click();
    await page.keyboard.press('Escape');
    await layersBtn.click();
    const railSwitch = panel.getByRole('switch', { name: 'Rail' });
    await expect(railSwitch).toHaveAttribute('data-state', 'partial');
    await expect(panel).toContainText('5 of 6 lines');

    // Clicking a layer name shows only that layer.
    await panel.getByRole('button', { name: /Rail/ }).first().click();
    await expect(page.locator('.filter-label')).toHaveText('Rail only');
    await expect(railSwitch).toHaveAttribute('data-state', 'on');
    await expect(panel.getByRole('switch', { name: 'Local' })).toHaveAttribute('aria-checked', 'false');

    // Show all restores all routes.
    await panel.getByRole('button', { name: 'Show all', exact: true }).click();
    await expect(page.locator('.filter-label')).toHaveText('All routes');

    // Escape closes Layers and returns focus to the Layers button.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(layersBtn).toBeFocused();
  });

  test('no counts appear in Layers when positions are down', async ({ page }) => {
    await page.route('**/positions.json*', route => route.fulfill({ json: [] }));
    await page.clock.install();
    await page.goto('/#map');
    await expect(page.locator('.bottom-bar')).toBeVisible({ timeout: 10000 });
    for (let i = 0; i < 16; i++) {
      await page.clock.runFor(1000);
      await page.waitForTimeout(25);
    }
    await expect(page.locator('.live-status')).toHaveText('Live vehicle data unavailable');
    await page.getByRole('button', { name: 'Layers' }).click();
    const panel = page.locator('#map-layers');
    await expect(panel).toBeVisible();
    await expect(panel).not.toContainText('trains now');
    await expect(panel).not.toContainText('buses now');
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

    const layersBtn = page.getByRole('button', { name: 'Layers' });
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
    await page.getByRole('button', { name: 'Share map' }).click();
    await expect(page.getByLabel('Copy map link')).toHaveValue(/,2$/);
  });

  for (const width of [390, 320]) {
    test(`bottom bar fits ${width} px with 44 px targets, no horizontal scroll, and readable attribution`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      await page.route('**/positions.json*', route => route.fulfill({ json: [] }));
      await page.goto('/#map');
      const bar = page.locator('.bottom-bar');
      await expect(bar).toBeVisible({ timeout: 10000 });
      await expect(page.locator('.maplibregl-ctrl-attrib')).toBeVisible({ timeout: 10000 });
      await expect(page.getByRole('button', { name: 'Share map' })).toBeVisible({ timeout: 10000 });

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow).toBe(false);

      const barBox = (await bar.boundingBox())!;
      expect(barBox.x).toBeGreaterThanOrEqual(0);
      expect(barBox.x + barBox.width).toBeLessThanOrEqual(width);

      for (const btn of await bar.locator('button').all()) {
        const b = (await btn.boundingBox())!;
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
      }

      const attribBox = (await page.locator('.maplibregl-ctrl-attrib').boundingBox())!;
      expect(barBox.y + barBox.height).toBeLessThanOrEqual(attribBox.y + 2);
    });
  }
});
