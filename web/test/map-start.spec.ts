import { test, expect } from '@playwright/test';

test('the full map moves to a shared location after opening downtown', async ({context,page})=>{
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({longitude:-118.192921,latitude:33.768071});
  await page.route('**/positions.json*', r=>r.fulfill({json:[]}));
  await page.goto('/');
  await page.getByRole('button',{name:'Open full map'}).click();
  await expect(page.getByRole('button',{name:'My location'})).toHaveClass(/active/,{timeout:15000});
  // Clicking during the flight stops MapLibre's camera animation.
  await page.waitForTimeout(1200);
  const canvas=page.locator('canvas.maplibregl-canvas');
  await expect(async()=>{
    await canvas.click();
    await expect(page.locator('.map-detail')).toContainText('Downtown Long Beach Station',{timeout:500});
  }).toPass({timeout:10000});
});
