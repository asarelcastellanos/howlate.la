import { test, expect, type Page } from '@playwright/test';

const score={ontime:60,pct5:15,med:30,p90:450};
const stops=['First','Second','Third'].map((name,i)=>({
  name,id:['3033','3120','104705'][i],lat:34,lon:-118+i*.004,n:700,all:{...score,ontime:60+i},
  cells:[{d:'wk-am',n:200,med:40,p90:500,pct5:19}]
}));
async function mock(page:Page,mode='normal'){
  const directions=[0,1].map(id=>({
    id,to:'Terminal',n:mode==='thin'?20:2100,sched:2300,all:{...score,est:110},
    profile:[8,9,32].map(h=>({...score,h,n:700,ontime:40+h})),
    stops:mode==='extra'?[stops[2],stops[0],{...stops[1],id:'old'}]:stops
  }));
  let fail=mode==='fail';
  await page.route('https://data.howlate.la/**',route=>{
    if(fail){fail=false;return route.fulfill({status:503})}
    if(route.request().url().endsWith('network.json'))return route.fulfill({json:{bus:{all:score}}});
    return route.fulfill({json:route.request().url().endsWith('current.json')?{prefix:'snapshot/'}:
      {first_day:'2025-01-01',last_day:'2025-03-01',directions}});
  });
  await page.goto('/routes/720');
}
test('direction, stop and time survive history and reload',async({page})=>{
  await mock(page);
  await expect(page.getByText(/On time for about/)).toBeVisible();
  const controls=page.locator('main select');
  await controls.nth(0).selectOption('1');
  await controls.nth(1).selectOption('3120');
  await controls.nth(2).selectOption('wk-am');
  await expect(page.getByText(/19.0% ran over 5 minutes late/)).toBeVisible();
  await page.reload();
  await expect(controls.nth(2)).toHaveValue('wk-am');
  await page.goBack();
  await expect(controls.nth(0)).toHaveValue('0');
  await page.goForward();
  await expect(controls.nth(0)).toHaveValue('1');
  await expect(controls.nth(2)).toHaveValue('wk-am');
});
test('choosing an hour keeps the stop and adds no history',async({page})=>{
  await mock(page);
  await page.getByRole('slider',{name:'Explore stops'}).press('ArrowRight');
  const entries=await page.evaluate(()=>history.length);
  await page.getByRole('slider',{name:'Explore hours'}).press('ArrowRight');
  await expect(page).toHaveURL(/hour=9/);
  await expect(page).toHaveURL(/stop=3120/);
  expect(await page.evaluate(()=>history.length)).toBe(entries);
});
test('share a stop and export its preview',async({page,context})=>{
  await context.grantPermissions(['clipboard-write','clipboard-read']);
  await mock(page);
  await page.getByRole('slider',{name:'Explore stops'}).press('ArrowRight');
  await expect(page.locator('main select').nth(1)).toHaveValue('3120');
  await page.getByText('Share this stop',{exact:true}).click();
  const download=page.waitForEvent('download');
  await page.getByText('Save image').click();
  const stream=await (await download).createReadStream();
  const chunks=[];
  for await(const chunk of stream) chunks.push(chunk);
  expect(Buffer.concat(chunks).subarray(1,4).toString()).toBe('PNG');
  await page.getByText('Copy link').click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  await page.goto(await page.evaluate(()=>navigator.clipboard.readText()));
  await expect(page.locator('main select').nth(1)).toHaveValue('3120');
});
test('retry after a failed request',async({page})=>{
  await mock(page,'fail');
  await page.getByRole('button',{name:'Try again'}).click();
  await expect(page.locator('#method')).toBeVisible();
});
test('thin data has no share action',async({page})=>{
  await mock(page,'thin');
  await expect(page.getByText(/Too little data/)).toBeVisible();
  await expect(page.getByRole('button',{name:/Share/})).toHaveCount(0);
});
test('timetable order separates retired stops',async({page})=>{
  await mock(page,'extra');
  await page.getByText('Compare all 3 stops').click();
  await expect(page.locator('.connected button').first()).toContainText('First');
  await expect(page.locator('.connected button')).toHaveCount(2);
  await expect(page.getByText('Outside the current timetable',{exact:true})).toBeVisible();
});
test('daylight rankings and keyboard hour changes',async({page})=>{
  await mock(page);
  await expect(page.getByText(/Across all Metro buses/)).toBeVisible();
  await page.locator('.rank').first().click();
  await expect(page).toHaveURL(/hour=32/);
  await page.getByRole('slider',{name:'Explore hours'}).press('ArrowRight');
  await expect(page).toHaveURL(/hour=33/);
  await expect(page.getByText(/No timed arrivals at this hour/)).toBeVisible();
});
